import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Branch, Prisma } from '../../generated/prisma/client';

export interface CreateBranchData {
  name: string;
  address: string | null;
  phone: string | null;
}

export interface UpdateBranchData {
  name?: string;
  address?: string | null;
  phone?: string | null;
  isActive?: boolean;
}

@Injectable()
export class BranchesRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(): Promise<Branch[]> {
    return this.prisma.branch.findMany({
      orderBy: [{ createdAt: 'asc' }],
    });
  }

  findById(id: string): Promise<Branch | null> {
    return this.prisma.branch.findUnique({ where: { id } });
  }

  findByNameInsensitive(name: string, excludeId?: string): Promise<Branch | null> {
    return this.prisma.branch.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
  }

  /** First active branch; used when a request does not name one. */
  findDefault(): Promise<Branch | null> {
    return this.prisma.branch.findFirst({
      where: { isActive: true },
      orderBy: [{ createdAt: 'asc' }],
    });
  }

  create(data: CreateBranchData): Promise<Branch> {
    return this.prisma.branch.create({ data });
  }

  update(id: string, data: UpdateBranchData): Promise<Branch> {
    return this.prisma.branch.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.address !== undefined ? { address: data.address } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      } as Prisma.BranchUpdateInput,
    });
  }
}
