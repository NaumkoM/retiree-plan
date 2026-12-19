-- CreateTable: Liability (mortgages, investment loans, lines of credit)
CREATE TABLE "Liability" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "liabilityType" TEXT NOT NULL DEFAULT 'OTHER',
    "balance" REAL NOT NULL,
    "interestRate" REAL NOT NULL DEFAULT 0,
    "annualPayment" REAL,
    "payoffAge" INTEGER,
    "interestDeductible" BOOLEAN NOT NULL DEFAULT false,
    "memberId" TEXT,
    "householdId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Liability_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Liability_householdId_idx" ON "Liability"("householdId");
