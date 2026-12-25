import {
  buildPaginatedResult,
  getPaginationParams,
  PaginationQueryDto,
} from './pagination-query.dto';

describe('pagination helpers', () => {
  it('computes skip/take from page and limit', () => {
    const query = Object.assign(new PaginationQueryDto(), { page: 3, limit: 25 });
    expect(getPaginationParams(query)).toEqual({ page: 3, limit: 25, skip: 50, take: 25 });
  });

  it('falls back to defaults when properties are missing', () => {
    const query = {} as PaginationQueryDto;
    expect(getPaginationParams(query)).toEqual({ page: 1, limit: 20, skip: 0, take: 20 });
  });

  it('builds metadata for a middle page', () => {
    const result = buildPaginatedResult([{ id: 1 }], 45, 2, 20);
    expect(result).toEqual({
      data: [{ id: 1 }],
      meta: {
        total: 45,
        page: 2,
        limit: 20,
        totalPages: 3,
        hasNextPage: true,
        hasPreviousPage: true,
      },
    });
  });

  it('handles an empty result set', () => {
    const result = buildPaginatedResult([], 0, 1, 20);
    expect(result.meta).toEqual({
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });
});
