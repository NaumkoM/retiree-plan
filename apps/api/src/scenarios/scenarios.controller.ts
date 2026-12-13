import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import { ScenariosService } from './scenarios.service';

@Controller('scenarios')
@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
export class ScenariosController {
  constructor(private scenariosService: ScenariosService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: { name: string; description?: string; householdId: string; parameters: Record<string, unknown> }) {
    return this.scenariosService.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.scenariosService.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'scenario' })
  findOne(@Param('id') id: string) {
    return this.scenariosService.findOne(id);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'scenario' })
  update(@Param('id') id: string, @Body() body: { name?: string; description?: string; parameters?: Record<string, unknown> }) {
    return this.scenariosService.update(id, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'scenario' })
  remove(@Param('id') id: string) {
    return this.scenariosService.remove(id);
  }
}
