import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import { ExpensesService, CreateExpenseDto, UpdateExpenseDto } from './expenses.service';

@Controller('expenses')
@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
export class ExpensesController {
  constructor(private expensesService: ExpensesService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: CreateExpenseDto) {
    return this.expensesService.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.expensesService.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'expense' })
  findOne(@Param('id') id: string) {
    return this.expensesService.findOne(id);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'expense' })
  update(@Param('id') id: string, @Body() body: UpdateExpenseDto) {
    return this.expensesService.update(id, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'expense' })
  remove(@Param('id') id: string) {
    return this.expensesService.remove(id);
  }
}
