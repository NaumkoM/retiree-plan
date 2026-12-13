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
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import {
  DecisionRecordsService,
  CreateDecisionRecordDto,
  UpdateDecisionRecordDto,
} from './decision-records.service';

@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
@Controller('decision-records')
export class DecisionRecordsController {
  constructor(private readonly svc: DecisionRecordsService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: CreateDecisionRecordDto) {
    return this.svc.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(
    @Param('householdId') householdId: string,
    @Query('status') status?: string,
    @Query('category') category?: string,
  ) {
    return this.svc.findByHousehold(householdId, { status, category });
  }

  @Get('household/:householdId/graph')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  getGraph(@Param('householdId') householdId: string) {
    return this.svc.getGraph(householdId);
  }

  @Get('household/:householdId/due-for-review')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  getDueForReview(@Param('householdId') householdId: string) {
    return this.svc.getDueForReview(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'decisionRecord' })
  findOne(
    @Param('id') id: string,
    @Query('householdId') householdId: string,
  ) {
    return this.svc.findOne(id, householdId);
  }

  @Patch(':id')
  @Owns({ in: 'param', key: 'id', kind: 'decisionRecord' })
  update(
    @Param('id') id: string,
    @Query('householdId') householdId: string,
    @Body() body: UpdateDecisionRecordDto,
  ) {
    return this.svc.update(id, householdId, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'decisionRecord' })
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id') id: string,
    @Query('householdId') householdId: string,
  ) {
    return this.svc.remove(id, householdId);
  }

  @Post(':id/supersede')
  @Owns({ in: 'param', key: 'id', kind: 'decisionRecord' }, { in: 'body', key: 'replacement.householdId', kind: 'household', optional: true })
  supersede(
    @Param('id') id: string,
    @Query('householdId') householdId: string,
    @Body() body: { replacement?: CreateDecisionRecordDto },
  ) {
    return this.svc.supersede(id, householdId, body.replacement);
  }
}
