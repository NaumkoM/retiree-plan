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
import {
  RealEstateService,
  CreateRealEstateDto,
  UpdateRealEstateDto,
} from './real-estate.service';

@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
@Controller('real-estate')
export class RealEstateController {
  constructor(private readonly svc: RealEstateService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: CreateRealEstateDto) {
    return this.svc.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.svc.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'realEstate' })
  findOne(@Param('id') id: string, @Query('householdId') householdId: string) {
    return this.svc.findOne(id, householdId);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'realEstate' })
  update(
    @Param('id') id: string,
    @Query('householdId') householdId: string,
    @Body() body: UpdateRealEstateDto,
  ) {
    return this.svc.update(id, householdId, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'realEstate' })
  remove(@Param('id') id: string, @Query('householdId') householdId: string) {
    return this.svc.remove(id, householdId);
  }
}
