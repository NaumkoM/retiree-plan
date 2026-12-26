import { Injectable } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateRealEstateDto {
  name: string;
  propertyType: string;
  currentValue: number;
  purchasePrice?: number;
  annualAppreciation?: number;
  grossRentalIncome?: number | null;
  rentalExpenses?: number | null;
  sellAtAge?: number | null;
  netProceedsPercent?: number;
  householdId: string;
}

export interface UpdateRealEstateDto {
  name?: string;
  propertyType?: string;
  currentValue?: number;
  purchasePrice?: number;
  annualAppreciation?: number;
  grossRentalIncome?: number | null;
  rentalExpenses?: number | null;
  sellAtAge?: number | null;
  netProceedsPercent?: number;
}

@Injectable()
export class RealEstateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HouseholdAccess,
  ) {}

  async create(dto: CreateRealEstateDto, userId: string) {
    const householdId = await this.access.ownHousehold(dto.householdId, userId);
    return this.prisma.realEstate.create({
      data: { ...this.access.storable('property', dto), householdId },
    });
  }

  async findByHousehold(householdId: string, userId: string) {
    await this.access.ownHousehold(householdId, userId);
    return this.prisma.realEstate.findMany({
      where: { householdId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(id: string, userId: string) {
    await this.access.ownRecord('property', id, userId);
    return this.prisma.realEstate.findUniqueOrThrow({
      where: { id },
    });
  }

  async update(id: string, dto: UpdateRealEstateDto, userId: string) {
    await this.access.ownRecord('property', id, userId);
    return this.prisma.realEstate.update({ where: { id }, data: this.access.storable('property', dto) });
  }

  async remove(id: string, userId: string) {
    await this.access.ownRecord('property', id, userId);
    return this.prisma.realEstate.delete({ where: { id } });
  }
}
