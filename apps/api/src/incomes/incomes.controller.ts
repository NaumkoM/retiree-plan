import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import { IncomesService, CreateIncomeDto, UpdateIncomeDto } from './incomes.service';

@Controller('incomes')
@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
export class IncomesController {
  constructor(private incomesService: IncomesService) {}

  @Post()
  @Owns({ in: 'body', key: 'memberId', kind: 'member' })
  create(@Body() body: CreateIncomeDto) {
    return this.incomesService.create(body);
  }

  @Get('member/:memberId')
  @Owns({ in: 'param', key: 'memberId', kind: 'member' })
  findByMember(@Param('memberId') memberId: string) {
    return this.incomesService.findByMember(memberId);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.incomesService.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'income' })
  findOne(@Param('id') id: string) {
    return this.incomesService.findOne(id);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'income' })
  update(@Param('id') id: string, @Body() body: UpdateIncomeDto) {
    return this.incomesService.update(id, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'income' })
  remove(@Param('id') id: string) {
    return this.incomesService.remove(id);
  }
}
