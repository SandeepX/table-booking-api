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

  listHours(): Promise<OpeningHour[]> {
    return this.prisma.openingHour.findMany({ orderBy: { dayOfWeek: 'asc' } });
  }

  listHolidays(): Promise<Holiday[]> {
    return this.prisma.holiday.findMany({ orderBy: { date: 'asc' } });
  }

  findHoliday(date: string): Promise<Holiday | null> {
    return this.prisma.holiday.findUnique({ where: { date } });
  }

  async replaceHours(hours: OpeningHourInput[]): Promise<OpeningHour[]> {
    await this.prisma.$transaction(
      hours.map((hour) =>
        this.prisma.openingHour.upsert({
          where: { dayOfWeek: hour.dayOfWeek },
          create: hour,
          update: {
            openMinute: hour.openMinute,
            closeMinute: hour.closeMinute,
            isClosed: hour.isClosed,
          },
        }),
      ),
    );
    return this.listHours();
  }

  createHoliday(data: HolidayInput): Promise<Holiday> {
    return this.prisma.holiday.create({ data });
  }

  async deleteHoliday(date: string): Promise<boolean> {
    const result = await this.prisma.holiday.deleteMany({ where: { date } });
    return result.count > 0;
  }
}
