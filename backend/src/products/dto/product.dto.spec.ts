import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateProductDto } from './create-product.dto';
import { ListProductsQueryDto, MAX_PAGE } from './list-products-query.dto';
import { UpdateProductDto } from './update-product.dto';

// Validation rules of POST and PATCH /products, run through the same ValidationPipe as main.ts
// (IMS-10 | FR-PRD-01, FR-PRD-03, FR-PRD-05). No database needed
describe('Product DTO validation (IMS-10)', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const createMeta: ArgumentMetadata = { type: 'body', metatype: CreateProductDto };
  const updateMeta: ArgumentMetadata = { type: 'body', metatype: UpdateProductDto };

  const validBody = (overrides: Record<string, unknown> = {}) => ({
    sku: 'KB-K120',
    name: 'Logitech K120 Keyboard',
    categoryId: 1,
    purchasePrice: 700,
    sellingPrice: 950,
    minStock: 10,
    ...overrides,
  });

  // the 400 body lists one message per broken rule; the field name must be in it (NFR-USE-02)
  const messagesOf = async (promise: Promise<unknown>): Promise<string> => {
    try {
      await promise;
    } catch (e) {
      if (e instanceof BadRequestException) {
        return JSON.stringify(e.getResponse());
      }
      throw e;
    }
    throw new Error('expected a 400 but the value was accepted');
  };

  describe('CreateProductDto (POST /products)', () => {
    it('accepts a complete valid body and builds a CreateProductDto', async () => {
      const dto = await pipe.transform(validBody(), createMeta);
      expect(dto).toBeInstanceOf(CreateProductDto);
      expect(dto).toMatchObject({ sku: 'KB-K120', purchasePrice: 700, minStock: 10 });
    });

    it('trims sku and name', async () => {
      const dto = await pipe.transform(
        validBody({ sku: '  KB-1  ', name: '  Mouse ' }),
        createMeta,
      );
      expect(dto).toMatchObject({ sku: 'KB-1', name: 'Mouse' });
    });

    it('drops fields that are not in the DTO, so stockQty cannot be set (whitelist)', async () => {
      const dto = (await pipe.transform(
        validBody({ stockQty: 99, isActive: false, createdBy: 5 }),
        createMeta,
      )) as Record<string, unknown>;
      expect(dto.stockQty).toBeUndefined();
      expect(dto.isActive).toBeUndefined();
      expect(dto.createdBy).toBeUndefined();
    });

    it('accepts the lowest values: price 0, minStock 0 (FR-PRD-03 says >= 0)', async () => {
      const dto = await pipe.transform(
        validBody({ purchasePrice: 0, sellingPrice: 0, minStock: 0 }),
        createMeta,
      );
      expect(dto).toMatchObject({ purchasePrice: 0, sellingPrice: 0, minStock: 0 });
    });

    it('accepts the highest price the database allows, 9999999.99', async () => {
      await expect(
        pipe.transform(validBody({ sellingPrice: 9999999.99 }), createMeta),
      ).resolves.toBeDefined();
    });

    it.each(['sku', 'name', 'categoryId', 'purchasePrice', 'sellingPrice', 'minStock'])(
      'rejects a missing %s, naming the field (FR-PRD-01)',
      async (field) => {
        const body: Record<string, unknown> = validBody();
        delete body[field];
        expect(await messagesOf(pipe.transform(body, createMeta))).toContain(field);
      },
    );

    it.each([
      ['sku', ''],
      ['sku', '   '], // trimmed to empty
      ['sku', 'x'.repeat(41)],
      ['sku', 123],
      ['name', ''],
      ['name', 'x'.repeat(121)],
      ['categoryId', 0],
      ['categoryId', 1.5],
      ['categoryId', '1'],
      ['purchasePrice', -1],
      ['purchasePrice', 10000000],
      ['purchasePrice', '700'],
      ['purchasePrice', null],
      ['sellingPrice', -0.01],
      ['sellingPrice', 950.555], // more than 2 decimals
      ['sellingPrice', Number.NaN],
      ['minStock', 2.5],
      ['minStock', -1],
      ['minStock', '5'],
      ['minStock', 2147483648],
    ])('rejects %s = %j, naming the field', async (field, value) => {
      const messages = await messagesOf(pipe.transform(validBody({ [field]: value }), createMeta));
      expect(messages).toContain(field);
    });
  });

  describe('UpdateProductDto (PATCH /products/:id)', () => {
    it('accepts an empty body: nothing to change', async () => {
      const dto = await pipe.transform({}, updateMeta);
      expect(dto).toBeInstanceOf(UpdateProductDto);
    });

    it('accepts any single field on its own', async () => {
      await expect(pipe.transform({ sellingPrice: 990 }, updateMeta)).resolves.toBeDefined();
      await expect(pipe.transform({ minStock: 0 }, updateMeta)).resolves.toBeDefined();
      await expect(pipe.transform({ name: ' Renamed ' }, updateMeta)).resolves.toMatchObject({
        name: 'Renamed',
      });
    });

    it('drops stockQty and other unknown fields', async () => {
      const dto = (await pipe.transform({ name: 'x', stockQty: 5 }, updateMeta)) as Record<
        string,
        unknown
      >;
      expect(dto.stockQty).toBeUndefined();
    });

    it.each([
      ['sku', ''],
      ['sku', 'x'.repeat(41)],
      ['name', '   '],
      ['categoryId', 0],
      ['purchasePrice', -1],
      ['sellingPrice', 950.555],
      ['minStock', 2.5],
    ])('applies the create rules to a field that is sent: %s = %j', async (field, value) => {
      expect(await messagesOf(pipe.transform({ [field]: value }, updateMeta))).toContain(field);
    });

    // @IsOptional would let null through to Prisma and end as a 500; null must be a 400
    it.each(['sku', 'name', 'categoryId', 'purchasePrice', 'sellingPrice', 'minStock', 'isActive'])(
      'rejects %s sent as null',
      async (field) => {
        expect(await messagesOf(pipe.transform({ [field]: null }, updateMeta))).toContain(field);
      },
    );

    it.each([true, false])('accepts isActive = %j (FR-PRD-05)', async (isActive) => {
      await expect(pipe.transform({ isActive }, updateMeta)).resolves.toMatchObject({ isActive });
    });

    it.each(['false', 'true', 'no', 0, 1])(
      'rejects isActive = %j: only true or false',
      async (v) => {
        expect(await messagesOf(pipe.transform({ isActive: v }, updateMeta))).toContain('isActive');
      },
    );
  });
  // IMS-12 | FR-PRD-06: query string of GET /products. Values arrive as strings (or arrays when a
  // parameter is repeated), exactly as Express parses them
  describe('ListProductsQueryDto (GET /products)', () => {
    const queryMeta: ArgumentMetadata = { type: 'query', metatype: ListProductsQueryDto };
    const parse = (query: Record<string, unknown>) =>
      pipe.transform(query, queryMeta) as Promise<ListProductsQueryDto>;

    it('fills the defaults: status active, sort name asc, page 1, pageSize 20', async () => {
      expect(await parse({})).toMatchObject({
        status: 'active',
        sort: 'name',
        order: 'asc',
        page: 1,
        pageSize: 20,
      });
    });

    it('turns the strings into numbers and booleans, and trims q', async () => {
      const dto = await parse({
        q: '  k120  ',
        categoryId: '3',
        status: 'active',
        lowStock: 'true',
        sort: 'stock',
        order: 'desc',
        page: '2',
        pageSize: '100',
      });
      expect(dto).toMatchObject({
        q: 'k120',
        categoryId: 3,
        status: 'active',
        lowStock: true,
        sort: 'stock',
        order: 'desc',
        page: 2,
        pageSize: 100,
      });
    });

    it('reads lowStock=false as false, not as the truthy string "false"', async () => {
      expect((await parse({ lowStock: 'false' })).lowStock).toBe(false);
    });

    it('accepts the edges: page 1 and MAX_PAGE, pageSize 1 and 100, q of 120 characters', async () => {
      await expect(parse({ page: '1', pageSize: '1' })).resolves.toBeDefined();
      await expect(parse({ page: String(MAX_PAGE), pageSize: '100' })).resolves.toBeDefined();
      await expect(parse({ q: 'a'.repeat(120) })).resolves.toBeDefined();
    });

    it('continues accepting digit strings with leading zeroes', async () => {
      await expect(parse({ categoryId: '01', page: '01', pageSize: '01' })).resolves.toMatchObject({
        categoryId: 1,
        page: 1,
        pageSize: 1,
      });
    });

    it.each(['categoryId', 'page', 'pageSize'] as const)(
      'rejects non-digit numeric strings for %s',
      async (field) => {
        for (const value of ['1.0', '1e0', '1e1', '1.5', '+1', ' 1', '1 ', '0x1', 'abc', '']) {
          expect(await messagesOf(parse({ [field]: value }))).toContain(field);
        }
      },
    );

    it('the old name "size" is not a parameter any more: dropped, pageSize stays 20', async () => {
      const dto = await parse({ size: '5' });
      expect(dto).not.toHaveProperty('size');
      expect(dto.pageSize).toBe(20);
    });

    it('drops unknown parameters (whitelist)', async () => {
      const dto = await parse({ isActive: 'true', where: '1=1', orderBy: 'password_hash' });
      expect(dto).not.toHaveProperty('isActive');
      expect(dto).not.toHaveProperty('where');
      expect(dto).not.toHaveProperty('orderBy');
    });

    it.each([
      ['page', '0'],
      ['page', '-1'],
      ['page', '1.5'],
      ['page', 'abc'],
      ['page', String(MAX_PAGE + 1)],
      ['page', '1e20'], // would reach the database as a huge OFFSET
      ['pageSize', '0'],
      ['pageSize', '101'],
      ['pageSize', '1000000'],
      ['pageSize', 'abc'],
      ['categoryId', '0'],
      ['categoryId', 'abc'],
      ['categoryId', '2147483648'], // past the 32-bit INT column
      ['status', 'deleted'],
      ['status', 'ACTIVE'],
      ['lowStock', 'yes'],
      ['lowStock', '1'],
      ['sort', 'password_hash'], // only name, sku and stock may be sorted on
      ['sort', 'createdBy'],
      ['order', 'up'],
      ['order', 'asc; DROP TABLE products'],
      ['q', 'a'.repeat(121)],
      ['q', ['k120', 'mouse']], // ?q=k120&q=mouse
      ['status', ['active', 'all']],
    ])('rejects %s = %j with a 400 that names the parameter', async (field, value) => {
      expect(await messagesOf(parse({ [field]: value }))).toContain(field);
    });
  });
});
