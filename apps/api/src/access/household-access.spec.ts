/**
 * Two people, each with a household, against the real API and a real (temporary) database.
 * Everything one of them stores must be invisible and untouchable to the other (ADR 0028).
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const folder = mkdtempSync(path.join(tmpdir(), 'household-access-'));
const databaseUrl = `file:${path.join(folder, 'test.db').replace(/\\/g, '/')}`;
let app: INestApplication;
let base: string;
let prisma: any;

interface Person {
  token: string;
  household: string;
  /** Record ids by route. */
  ids: Record<string, string>;
}
let owner: Person;
let other: Person;

async function call(who: Person | null, method: string, url: string, body?: unknown) {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${who.token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** Each kind of record: its route, its table, what a new one needs, and one change to it. */
const RECORDS = [
  { route: 'members', table: 'householdMember', make: { name: 'Pat', dateOfBirth: '1980-01-01', province: 'ON' }, change: { name: 'Changed' } },
  { route: 'accounts', table: 'account', make: { name: 'Savings', type: 'TFSA', balance: 100 }, change: { balance: 5 } },
  { route: 'expenses', table: 'expense', make: { name: 'Food', category: 'Living', annualAmount: 100 }, change: { annualAmount: 5 } },
  { route: 'scenarios', table: 'scenario', make: { name: 'Base', parameters: { retirementAge: 65 } }, change: { name: 'Changed' } },
  { route: 'goals', table: 'goal', make: { name: 'Boat', targetAmount: 100 }, change: { targetAmount: 5 } },
  { route: 'milestones', table: 'milestoneEvent', make: { name: 'Gift', age: 60, amount: 100, type: 'income' }, change: { amount: 5 } },
  { route: 'real-estate', table: 'realEstate', make: { name: 'House', propertyType: 'RENTAL', currentValue: 100 }, change: { currentValue: 5 } },
  { route: 'liabilities', table: 'liability', make: { name: 'Loan', balance: 100 }, change: { balance: 5 } },
  { route: 'decision-records', table: 'decisionRecord', make: { title: 'Why', context: 'Because' }, change: { title: 'Changed' }, verb: 'PATCH' },
  { route: 'incomes', table: 'incomeSource', make: { name: 'Job', type: 'Employment', annualAmount: 100 }, change: { annualAmount: 5 } },
] as const;

const newRecord = (record: (typeof RECORDS)[number], person: Person) => ({
  ...record.make,
  ...(record.route === 'incomes' ? { memberId: person.ids.members } : { householdId: person.household }),
});

async function signUp(email: string): Promise<Person> {
  const signedUp = await call(null, 'POST', '/auth/register', { email, password: 'A-long-password-1!', name: email });
  const person: Person = { token: signedUp.body.accessToken, household: '', ids: {} };
  person.household = (await call(person, 'POST', '/households', { name: email, members: [] })).body.id;
  for (const record of RECORDS) {
    const made = await call(person, 'POST', `/${record.route}`, newRecord(record, person));
    expect(made.status, `${record.route}: ${JSON.stringify(made.body)}`).toBe(201);
    person.ids[record.route] = made.body.id;
  }
  const mapping = { householdId: person.household, ynabCategoryId: 'c1', ynabCategoryName: 'Food', localCategory: 'Living' };
  person.ids.mapping = (await call(person, 'POST', '/ynab/mappings', mapping)).body.id;
  return person;
}

/** Everything the owner has stored, to compare before and after. */
async function ownersRecords() {
  const stored: Record<string, unknown> = {};
  for (const { route, table } of RECORDS) {
    stored[route] = await prisma[table].findMany({
      where: route === 'incomes' ? { member: { householdId: owner.household } } : { householdId: owner.household },
    });
  }
  stored.mappings = await prisma.ynabCategoryMapping.findMany({ where: { householdId: owner.household } });
  return stored;
}

beforeAll(async () => {
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = 'test-only';
  process.env.ALLOW_SIGN_UPS = 'true';
  process.env.TOKEN_ENCRYPTION_KEY = '0'.repeat(64);

  const migrations = path.resolve(__dirname, '../../../../prisma/migrations');
  const client = createClient({ url: databaseUrl });
  for (const name of readdirSync(migrations, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    await client.executeMultiple(readFileSync(path.join(migrations, name, 'migration.sql'), 'utf8'));
  }
  client.close();

  // Imported late: the database service reads its path when it loads.
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module');
  const { PrismaService } = await import('../prisma/prisma.service');
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  prisma = app.get(PrismaService);
  owner = await signUp('owner@example.com');
  other = await signUp('other@example.com');
}, 60_000);

afterAll(async () => {
  delete process.env.ALLOW_SIGN_UPS;
  await app?.close();
  rmSync(folder, { recursive: true, force: true });
});

describe.each(RECORDS)("someone else's $route", (record) => {
  const verb = 'verb' in record ? record.verb : 'PUT';

  it('cannot be read, changed, deleted or added to', async () => {
    const before = await ownersRecords();
    const id = owner.ids[record.route];
    const answers = [
      ['list', await call(other, 'GET', `/${record.route}/household/${owner.household}`)],
      // The debts route has no way to read one.
      ...(record.route === 'liabilities' ? [] : [['read', await call(other, 'GET', `/${record.route}/${id}`)]]),
      // Some routes take the household in the address; naming the right one must not help.
      ...(record.route === 'liabilities' ? [] : [['read, household named', await call(other, 'GET', `/${record.route}/${id}?householdId=${owner.household}`)]]),
      ['add', await call(other, 'POST', `/${record.route}`, { ...newRecord(record, owner), name: 'Planted' })],
      ['change', await call(other, verb, `/${record.route}/${id}?householdId=${owner.household}`, record.change)],
      ['delete', await call(other, 'DELETE', `/${record.route}/${id}?householdId=${owner.household}`)],
    ] as Array<[string, { status: number }]>;
    expect(Object.fromEntries(answers.map(([what, answer]) => [what, answer.status]))).toEqual(
      Object.fromEntries(answers.map(([what]) => [what, 404])),
    );
    expect(await ownersRecords()).toEqual(before);
  });

  it('do not gain a record through a change to your own', async () => {
    const before = await ownersRecords();
    const mine = `/${record.route}/${other.ids[record.route]}`;
    for (const move of [
      { householdId: owner.household },
      { household: { connect: { id: owner.household } } },
      { memberId: owner.ids.members },
      { member: { connect: { id: owner.ids.members } } },
    ]) {
      await call(other, verb, mine, move);
    }
    expect(await ownersRecords()).toEqual(before);
  });

  it('are still there for their owner', async () => {
    const id = owner.ids[record.route];
    const listed = await call(owner, 'GET', `/${record.route}/household/${owner.household}`);
    expect(listed.body.map((item: any) => item.id)).toContain(id);
    const changed = await call(owner, verb, `/${record.route}/${id}`, record.change);
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject(record.change);
  });
});

it('covers every table that belongs to a household', async () => {
  const { Prisma } = await import('@prisma/client');
  const { TABLES_WITH_ACCESS } = await import('./household-access');
  const held = Prisma.dmmf.datamodel.models
    .filter((model) => model.fields.some((field) => field.type === 'Household' || field.type === 'HouseholdMember'))
    .map((model) => model.name[0].toLowerCase() + model.name.slice(1))
    // The household itself, and the person signed in.
    .filter((name) => name !== 'household' && name !== 'user');
  expect([...TABLES_WITH_ACCESS].sort()).toEqual(held.sort());
});

it("does not show a member's incomes to someone else", async () => {
  expect((await call(other, 'GET', `/incomes/member/${owner.ids.members}`)).status).toBe(404);
  expect((await call(owner, 'GET', `/incomes/member/${owner.ids.members}`)).body).toHaveLength(1);
});

it('moves an income to another member of the same household', async () => {
  const partner = await call(owner, 'POST', '/members', { ...RECORDS[0].make, householdId: owner.household });
  const moved = await call(owner, 'PUT', `/incomes/${owner.ids.incomes}`, { memberId: partner.body.id });
  expect(moved.body.memberId).toBe(partner.body.id);
  await call(owner, 'PUT', `/incomes/${owner.ids.incomes}`, { memberId: owner.ids.members });
});

describe('links between records', () => {
  it("refuses to link a decision to someone else's, and shows nothing of it", async () => {
    const mine = `/decision-records/${other.ids['decision-records']}`;
    const theirs = owner.ids['decision-records'];
    for (const link of [{ relatedDecisionIds: [theirs] }, { supersededById: theirs }, { relatedTo: { connect: [{ id: theirs }] } }]) {
      const changed = await call(other, 'PATCH', mine, link);
      const added = await call(other, 'POST', '/decision-records', { householdId: other.household, title: 't', context: 'c', ...link });
      expect(JSON.stringify([changed.body, added.body])).not.toContain(theirs);
    }
    expect((await call(other, 'GET', mine)).body).toMatchObject({ relatedTo: [], supersededBy: null });
  });

  it('still links decisions of one household', async () => {
    const second = await call(owner, 'POST', '/decision-records', { householdId: owner.household, title: 't', context: 'c' });
    const linked = await call(owner, 'PATCH', `/decision-records/${second.body.id}`, {
      relatedDecisionIds: [owner.ids['decision-records']],
      supersededById: owner.ids['decision-records'],
    });
    expect(linked.body.relatedTo).toHaveLength(1);
    expect(linked.body.supersededBy.id).toBe(owner.ids['decision-records']);
  });

  it("does not import a balance into someone else's account", async () => {
    const before = await ownersRecords();
    const answer = await call(other, 'POST', '/import/ofx/apply', {
      householdId: other.household,
      accounts: [{ accountId: '1', localAccountType: 'TFSA', balance: 1, currency: 'CAD', matchedLocalAccountId: owner.ids.accounts }],
    });
    expect(answer.status).toBe(404);
    expect(await ownersRecords()).toEqual(before);
  });
});

describe('YNAB, brokerage and imports', () => {
  it("cannot reach someone else's category mappings", async () => {
    const before = await ownersRecords();
    const mapping = { householdId: owner.household, ynabCategoryId: 'c1', ynabCategoryName: 'X', localCategory: 'Changed' };
    expect((await call(other, 'GET', `/ynab/mappings?householdId=${owner.household}`)).status).toBe(404);
    expect((await call(other, 'POST', '/ynab/mappings', mapping)).status).toBe(404);
    expect((await call(other, 'DELETE', `/ynab/mappings/${owner.ids.mapping}`)).status).toBe(404);
    expect(await ownersRecords()).toEqual(before);
  });

  it('checks the household before it calls YNAB or a brokerage', async () => {
    const body = { householdId: owner.household };
    for (const [method, url] of [
      ['POST', '/ynab/sync'],
      ['GET', `/ynab/net-worth-history?householdId=${owner.household}`],
      ['POST', '/brokerage/questrade/sync'],
      ['POST', '/brokerage/questrade/sync-positions'],
    ]) {
      const answer = await call(other, method, url, method === 'POST' ? body : undefined);
      expect([url, answer.status, answer.body.message]).toEqual([url, 404, 'Household not found']);
    }
  });

  it('refuses a household given as a filter instead of an id', async () => {
    const everyone = { not: '' };
    const accounts = [{ accountId: '1', localAccountType: 'TFSA', balance: 1, currency: 'CAD' }];
    expect((await call(other, 'POST', '/import/ofx/apply', { householdId: everyone, accounts })).status).toBe(404);
    expect((await call(other, 'POST', '/ynab/sync', { householdId: everyone })).status).toBe(404);
    expect((await call(other, 'POST', '/goals', { ...RECORDS[4].make, householdId: everyone })).status).toBe(404);
  });

  it('lets the owner remove a mapping', async () => {
    expect((await call(owner, 'DELETE', `/ynab/mappings/${owner.ids.mapping}`)).status).toBe(204);
  });
});
