import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../auth/current-user.decorator';
import { MembersService, CreateMemberDto, UpdateMemberDto } from './members.service';

@Controller('members')
@UseGuards(AuthGuard('jwt'))
export class MembersController {
  constructor(private membersService: MembersService) {}

  @Post()
  create(@Body() body: CreateMemberDto, @CurrentUser() user: { id: string }) {
    return this.membersService.create(body, user.id);
  }

  @Get('household/:householdId')
  findByHousehold(@Param('householdId') householdId: string, @CurrentUser() user: { id: string }) {
    return this.membersService.findByHousehold(householdId, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.membersService.findOne(id, user.id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateMemberDto, @CurrentUser() user: { id: string }) {
    return this.membersService.update(id, body, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.membersService.remove(id, user.id);
  }
}
