import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../auth/current-user.decorator';
import { ExpensesService, CreateExpenseDto, UpdateExpenseDto } from './expenses.service';

@Controller('expenses')
@UseGuards(AuthGuard('jwt'))
export class ExpensesController {
  constructor(private expensesService: ExpensesService) {}

  @Post()
  create(@Body() body: CreateExpenseDto, @CurrentUser() user: { id: string }) {
    return this.expensesService.create(body, user.id);
  }

  @Get('household/:householdId')
  findByHousehold(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.expensesService.findByHousehold(householdId, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.expensesService.findOne(id, user.id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateExpenseDto, @CurrentUser() user: { id: string }) {
    return this.expensesService.update(id, body, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.expensesService.remove(id, user.id);
  }
}
