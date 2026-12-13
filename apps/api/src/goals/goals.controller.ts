import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import { GoalsService, CreateGoalDto, UpdateGoalDto } from './goals.service';

@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
@Controller('goals')
export class GoalsController {
  constructor(private readonly svc: GoalsService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: CreateGoalDto) {
    return this.svc.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.svc.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'goal' })
  findOne(@Param('id') id: string, @Query('householdId') householdId: string) {
    return this.svc.findOne(id, householdId);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'goal' })
  update(
    @Param('id') id: string,
    @Query('householdId') householdId: string,
    @Body() body: UpdateGoalDto,
  ) {
    return this.svc.update(id, householdId, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'goal' })
  remove(@Param('id') id: string, @Query('householdId') householdId: string) {
    return this.svc.remove(id, householdId);
  }
}
