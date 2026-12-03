import { Body, Controller, Delete, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common'
import type { ParticipantDto } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import {
  parseParticipantAttachBody,
  parseParticipantTagsBody,
  parseParticipantUpdateBody,
} from './participant-body'
import { ParticipantsService } from './participants.service'

@Controller('participants')
@UseGuards(AuthenticatedGuard)
export class ParticipantsController {
  constructor(
    private readonly participants: ParticipantsService,
    private readonly callers: CallerService
  ) {}

  @Patch(':id')
  async update(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ParticipantDto> {
    const input = parseParticipantUpdateBody(body)
    return this.participants.update(await this.callers.load(userId), id, input)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@UserId() userId: string, @Param('id') id: string): Promise<void> {
    await this.participants.remove(await this.callers.load(userId), id)
  }

  @Patch(':id/tags')
  async setTags(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ParticipantDto> {
    const tags = parseParticipantTagsBody(body)
    return this.participants.setTags(await this.callers.load(userId), id, tags)
  }

  @Post(':id/documents')
  @HttpCode(204)
  async attach(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<void> {
    const { documentId, purpose } = parseParticipantAttachBody(body)
    await this.participants.attach(await this.callers.load(userId), id, purpose, documentId)
  }

  @Delete(':id/documents/:documentId')
  @HttpCode(204)
  async detach(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('documentId') documentId: string
  ): Promise<void> {
    await this.participants.detach(await this.callers.load(userId), id, documentId)
  }
}
