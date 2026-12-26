import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  DecisionRecordsService,
  CreateDecisionRecordDto,
  UpdateDecisionRecordDto,
} from './decision-records.service';

@UseGuards(AuthGuard('jwt'))
@Controller('decision-records')
export class DecisionRecordsController {
  constructor(private readonly svc: DecisionRecordsService) {}

  @Post()
  create(@Body() body: CreateDecisionRecordDto, @CurrentUser() user: { id: string }) {
    return this.svc.create(body, user.id);
  }

  @Get('household/:householdId')
  findByHousehold(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Query('status') status?: string,
    @Query('category') category?: string,
  ) {
    return this.svc.findByHousehold(householdId, { status, category }, user.id);
  }

  @Get('household/:householdId/graph')
  getGraph(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.svc.getGraph(householdId, user.id);
  }

  @Get('household/:householdId/due-for-review')
  getDueForReview(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.svc.getDueForReview(householdId, user.id);
  }

  @Get(':id')
  findOne(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.svc.findOne(id, user.id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() body: UpdateDecisionRecordDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.svc.update(id, body, user.id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.svc.remove(id, user.id);
  }

  @Post(':id/supersede')
  supersede(
    @Param('id') id: string,
    @Body() body: { replacement?: CreateDecisionRecordDto },
    @CurrentUser() user: { id: string },
  ) {
    return this.svc.supersede(id, body.replacement, user.id);
  }
}
