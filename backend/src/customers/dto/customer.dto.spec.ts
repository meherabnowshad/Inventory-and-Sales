import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCustomerDto } from './create-customer.dto';
import { UpdateCustomerDto } from './update-customer.dto';
import { ListCustomersQueryDto } from './list-customers-query.dto';

// Names of the fields that fail validation
async function badFields(type: new () => object, body: object) {
  const errors = await validate(plainToInstance(type, body));
  return errors.map((error) => error.property).sort();
}

describe('Customer DTO rules (IMS-16)', () => {
  const valid = { name: 'Rahim', phone: '01711000001' };

  it('trims text and turns a blank email or address into null', async () => {
    const dto = plainToInstance(CreateCustomerDto, {
      name: '  Rahim  ',
      phone: ' 01711000001 ',
      email: '   ',
      address: '',
    });

    expect(await validate(dto)).toEqual([]);
    expect(dto).toMatchObject({ ...valid, email: null, address: null });
  });

  it.each(['0171100000', '017110000012', '02711000001', '+8801711000001', '0171100000a'])(
    'rejects phone %s',
    async (phone) => {
      expect(await badFields(CreateCustomerDto, { ...valid, phone })).toEqual(['phone']);
    },
  );

  it('requires name and phone and checks email and lengths', async () => {
    expect(await badFields(CreateCustomerDto, {})).toEqual(['name', 'phone']);
    expect(
      await badFields(CreateCustomerDto, {
        name: 'a'.repeat(121),
        phone: valid.phone,
        email: 'not-an-email',
        address: 'a'.repeat(256),
      }),
    ).toEqual(['address', 'email', 'name']);
  });

  it('rejects a zero byte in name, address and search text', async () => {
    const nul = String.fromCharCode(0);
    const body = { name: `a${nul}b`, address: `a${nul}b` };

    expect(await badFields(CreateCustomerDto, { ...valid, ...body })).toEqual(['address', 'name']);
    expect(await badFields(UpdateCustomerDto, body)).toEqual(['address', 'name']);
    expect(await badFields(ListCustomersQueryDto, { q: nul })).toEqual(['q']);
    expect(await badFields(ListCustomersQueryDto, {})).toEqual([]);
  });

  it('accepts sort name or newest, defaults to name and rejects anything else', async () => {
    expect(plainToInstance(ListCustomersQueryDto, {}).sort).toBe('name');
    expect(await badFields(ListCustomersQueryDto, { sort: 'newest' })).toEqual([]);
    expect(await badFields(ListCustomersQueryDto, { sort: 'oldest' })).toEqual(['sort']);
    expect(await badFields(ListCustomersQueryDto, { sort: 'name;DROP' })).toEqual(['sort']);
    expect(await badFields(ListCustomersQueryDto, { sort: 'NEWEST' })).toEqual(['sort']);
    expect(await badFields(ListCustomersQueryDto, { sort: '' })).toEqual(['sort']);
    expect(await badFields(ListCustomersQueryDto, { sort: ['name', 'newest'] })).toEqual(['sort']);
  });

  // The database counts the selector U+FE0F as a character, so the API must too
  it('counts length the way the database does', async () => {
    const mark = '\u2714\uFE0F';
    const emoji = '\u{1F600}';

    expect(
      await badFields(CreateCustomerDto, {
        ...valid,
        name: mark.repeat(61),
        address: mark.repeat(128),
      }),
    ).toEqual(['address', 'name']);
    expect(await badFields(CreateCustomerDto, { ...valid, name: emoji.repeat(120) })).toEqual([]);
  });

  it('rejects null name, phone and isActive on update, but allows clearing email', async () => {
    expect(await badFields(UpdateCustomerDto, { name: null, phone: null, isActive: null })).toEqual(
      ['isActive', 'name', 'phone'],
    );
    expect(await badFields(UpdateCustomerDto, { email: null, address: null })).toEqual([]);
  });
});
