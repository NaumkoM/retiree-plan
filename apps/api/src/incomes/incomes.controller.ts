import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../auth/current-user.decorator';
import { IncomesService, CreateIncomeDto, UpdateIncomeDto } from './incomes.service';

@Controller('incomes')
@UseGuards(AuthGuard('jwt'))
export class IncomesController {
  constructor(private incomesService: IncomesService) {}

  @Post()
  create(@Body() body: CreateIncomeDto, @CurrentUser() user: { id: string }) {
    return this.incomesService.create(body, user.id);
  }

  @Get('member/:memberId')
  findByMember(@Param('memberId') memberId: string, @CurrentUser() user: { id: string }) {
    return this.incomesService.findByMember(memberId, user.id);
  }

  @Get('household/:householdId')
  findByHousehold(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.incomesService.findByHousehold(householdId, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.incomesService.findOne(id, user.id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateIncomeDto, @CurrentUser() user: { id: string }) {
    return this.incomesService.update(id, body, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.incomesService.remove(id, user.id);
  }
}
