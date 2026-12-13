import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import {
  MilestonesService,
  CreateMilestoneDto,
  UpdateMilestoneDto,
} from './milestones.service';

@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
@Controller('milestones')
export class MilestonesController {
  constructor(private readonly svc: MilestonesService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: CreateMilestoneDto) {
    return this.svc.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.svc.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'milestone' })
  findOne(@Param('id') id: string) {
    return this.svc.findOne(id);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'milestone' })
  update(@Param('id') id: string, @Body() body: UpdateMilestoneDto) {
    return this.svc.update(id, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'milestone' })
  remove(@Param('id') id: string) {
    return this.svc.remove(id);
  }
}
