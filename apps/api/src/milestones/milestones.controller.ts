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
import { CurrentUser } from '../auth/current-user.decorator';
import {
  MilestonesService,
  CreateMilestoneDto,
  UpdateMilestoneDto,
} from './milestones.service';

@UseGuards(AuthGuard('jwt'))
@Controller('milestones')
export class MilestonesController {
  constructor(private readonly svc: MilestonesService) {}

  @Post()
  create(@Body() body: CreateMilestoneDto, @CurrentUser() user: { id: string }) {
    return this.svc.create(body, user.id);
  }

  @Get('household/:householdId')
  findByHousehold(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.svc.findByHousehold(householdId, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.svc.findOne(id, user.id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateMilestoneDto, @CurrentUser() user: { id: string }) {
    return this.svc.update(id, body, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.svc.remove(id, user.id);
  }
}
