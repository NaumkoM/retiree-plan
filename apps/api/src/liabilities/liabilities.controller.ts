import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateLiabilityDto, LiabilitiesService, LiabilityInput } from './liabilities.service';

@UseGuards(AuthGuard('jwt'))
@Controller('liabilities')
export class LiabilitiesController {
  constructor(private readonly svc: LiabilitiesService) {}

  @Get('household/:householdId')
  findByHousehold(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.svc.findByHousehold(householdId, user.id);
  }

  @Post()
  create(@Body() body: CreateLiabilityDto, @CurrentUser() user: { id: string }) {
    return this.svc.create(body, user.id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: LiabilityInput, @CurrentUser() user: { id: string }) {
    return this.svc.update(id, body, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.svc.remove(id, user.id);
  }
}
