import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { HouseholdOwnershipGuard } from '../ownership/ownership.guard';
import { Owns } from '../ownership/owns.decorator';
import { MembersService, CreateMemberDto, UpdateMemberDto } from './members.service';

@Controller('members')
@UseGuards(AuthGuard('jwt'), HouseholdOwnershipGuard)
export class MembersController {
  constructor(private membersService: MembersService) {}

  @Post()
  @Owns({ in: 'body', key: 'householdId', kind: 'household' })
  create(@Body() body: CreateMemberDto) {
    return this.membersService.create(body);
  }

  @Get('household/:householdId')
  @Owns({ in: 'param', key: 'householdId', kind: 'household' })
  findByHousehold(@Param('householdId') householdId: string) {
    return this.membersService.findByHousehold(householdId);
  }

  @Get(':id')
  @Owns({ in: 'param', key: 'id', kind: 'member' })
  findOne(@Param('id') id: string) {
    return this.membersService.findOne(id);
  }

  @Put(':id')
  @Owns({ in: 'param', key: 'id', kind: 'member' })
  update(@Param('id') id: string, @Body() body: UpdateMemberDto) {
    return this.membersService.update(id, body);
  }

  @Delete(':id')
  @Owns({ in: 'param', key: 'id', kind: 'member' })
  remove(@Param('id') id: string) {
    return this.membersService.remove(id);
  }
}
