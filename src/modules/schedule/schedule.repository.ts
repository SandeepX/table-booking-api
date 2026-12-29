import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Holiday, OpeningHour } from '../../generated/prisma/client';

export interface OpeningHourInput {
  dayOfWeek: number;
  openMinute: number;
  closeMinute: number;
  isClosed: boolean;
}

export interface HolidayInput {
  date: string;
  name: string;
  isClosed: boolean;
  openMinute: number | null;
  closeMinute: number | null;
}

@Injectable()
export class ScheduleRepository {
  constructor(private readonly prisma: PrismaService) {}

  listHours(branchId: string): Promise<OpeningHour[]> {
    return this.prisma.openingHour.findMany({
      where: { branchId },
      orderBy: { dayOfWeek: 'asc' },
    });
  }

  listHolidays(branchId: string): Promise<Holiday[]> {
    return this.prisma.holiday.findMany({
      where: { branchId },
      orderBy: { date: 'asc' },
    });
  }

  findHoliday(branchId: string, date: string): Promise<Holiday | null> {
    return this.prisma.holiday.findUnique({
      where: { branchId_date: { branchId, date } },
    });
  }

  async replaceHours(
    branchId: string,
    hours: OpeningHourInput[],
  ): Promise<OpeningHour[]> {
    await this.prisma.$transaction(
      hours.map((hour) =>
        this.prisma.openingHour.upsert({
          where: {
            branchId_dayOfWeek: { branchId, dayOfWeek: hour.dayOfWeek },
          },
          create: { ...hour, branchId },
          update: {
            openMinute: hour.openMinute,
            closeMinute: hour.closeMinute,
            isClosed: hour.isClosed,
          },
        }),
      ),
    );
    return this.listHours(branchId);
  }

  createHoliday(branchId: string, data: HolidayInput): Promise<Holiday> {
    return this.prisma.holiday.create({ data: { ...data, branchId } });
  }

  async deleteHoliday(branchId: string, date: string): Promise<boolean> {
    const result = await this.prisma.holiday.deleteMany({
      where: { branchId, date },
    });
    return result.count > 0;
  }
}
