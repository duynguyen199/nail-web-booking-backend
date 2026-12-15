import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from 'src/prisma/prisma.service';
import { claimNoShow } from 'src/scheduling/no-show';

@Injectable()
@Processor('autoCancelQueue')
export class AutoCancelProcessor extends WorkerHost {
  constructor(private prismaService: PrismaService) {
    super();
  }

  async process(job: Job<{ appointmentId: string; startAt?: string }>) {
    const { appointmentId, startAt } = job.data;
    const existing = await this.prismaService.appointment.findUnique({
      where: { id: appointmentId },
      include: { checkins: true },
    });
    if (!existing || existing.checkins.length > 0) return;
    await claimNoShow(this.prismaService, appointmentId, startAt);
  }
}
