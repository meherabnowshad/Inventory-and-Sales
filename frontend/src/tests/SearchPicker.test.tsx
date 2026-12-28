import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchPicker } from '../components/purchase-orders/SearchPicker';
import type { PickerOption } from '../components/purchase-orders/SearchPicker';

// IMS-20: one searchable picker for the supplier and for every product line

const TECH: PickerOption = { id: 1, label: 'Tech Source BD', detail: '01911000002' };
const RAHMAN: PickerOption = { id: 2, label: 'Rahman Traders', detail: '01811000001' };

function setup(overrides: Partial<Parameters<typeof SearchPicker>[0]> = {}) {
  const search = vi.fn().mockResolvedValue([TECH, RAHMAN]);
  const onChange = vi.fn();
  const view = render(
    <SearchPicker
      id="supplier"
      label="Supplier"
      value={null}
      onChange={onChange}
      search={search}
      {...overrides}
    />,
  );
  return { search, onChange, input: screen.getByLabelText('Supplier'), ...view };
}

describe('SearchPicker (IMS-20)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for the first options when the field is clicked, without typing', async () => {
    const { search, input } = setup();

    fireEvent.click(input);

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('');
    expect(await screen.findByRole('option', { name: /Tech Source BD/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Rahman Traders/ })).toBeInTheDocument();
  });

  it('does not search or open when the field only gets focus (a failed Save moves the cursor there)', () => {
    const { search, input } = setup();

    fireEvent.focus(input);

    expect(search).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('opens with the Down arrow key when the list is closed', async () => {
    const { search, input } = setup();

    fireEvent.keyDown(input, { key: 'ArrowDown' });

    expect(search).toHaveBeenCalledWith('');
    expect(await screen.findByRole('option', { name: /Tech Source BD/ })).toBeInTheDocument();
  });

  it('reopens with what the user typed, not with everything, after Escape and the Down arrow', async () => {
    const { search, input } = setup();

    fireEvent.change(input, { target: { value: 'tech' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('tech');
    expect(await screen.findByRole('option', { name: /Tech Source BD/ })).toBeInTheDocument();
  });

  it('a second click while the list is open does not search again', async () => {
    const { search, input } = setup();

    fireEvent.click(input);
    await screen.findByRole('option', { name: /Tech Source BD/ });
    fireEvent.click(input);

    expect(search).toHaveBeenCalledTimes(1);
  });

  it('searches 300 ms after the user stops typing, with the trimmed text', async () => {
    vi.useFakeTimers();
    const { search, input } = setup();

    fireEvent.change(input, { target: { value: '  tech ' } });
    await act(async () => {
      vi.advanceTimersByTime(299);
    });
    expect(search).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('tech');
  });

  it('picking an option reports it, shows its name in the field and closes the list', async () => {
    const { onChange, input } = setup();
    fireEvent.click(input);

    fireEvent.click(await screen.findByRole('option', { name: /Rahman Traders/ }));

    expect(onChange).toHaveBeenCalledWith(RAHMAN);
    expect(input).toHaveValue('Rahman Traders');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows the chosen value it is given', () => {
    const { input } = setup({ value: TECH });
    expect(input).toHaveValue('Tech Source BD');
  });

  it('says "No results" when nothing matches', async () => {
    const { input } = setup({ search: vi.fn().mockResolvedValue([]) });

    fireEvent.click(input);

    expect(await screen.findByText('No results')).toBeInTheDocument();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('says the search failed when the request fails', async () => {
    const { input } = setup({ search: vi.fn().mockRejectedValue(new Error('down')) });

    fireEvent.click(input);

    expect(await screen.findByText('Could not search. Try again.')).toBeInTheDocument();
  });

  it('keeps only the answer of the newest search when two overlap', async () => {
    let resolveFirst: (options: PickerOption[]) => void = () => {};
    let resolveSecond: (options: PickerOption[]) => void = () => {};
    const search = vi
      .fn()
      .mockImplementationOnce(() => new Promise<PickerOption[]>((r) => (resolveFirst = r)))
      .mockImplementationOnce(() => new Promise<PickerOption[]>((r) => (resolveSecond = r)));
    const { input } = setup({ search });

    fireEvent.click(input); // first search, slow
    fireEvent.change(input, { target: { value: 'rah' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 320)); // second search starts
    });
    await act(async () => resolveSecond([RAHMAN]));
    await act(async () => resolveFirst([TECH])); // old answer comes late

    expect(screen.getByRole('option', { name: /Rahman Traders/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Tech Source BD/ })).not.toBeInTheDocument();
  });

  it('works with the keyboard: arrows move, Enter picks, Escape closes', async () => {
    const { onChange, input } = setup();
    fireEvent.click(input);
    await screen.findByRole('listbox');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(RAHMAN);

    fireEvent.click(input);
    await screen.findByRole('listbox');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('puts the chosen name back in the field when the user leaves it with other text typed', async () => {
    const { input } = setup({ value: TECH });
    fireEvent.click(input);
    fireEvent.change(input, { target: { value: 'half typed' } });

    fireEvent.blur(input);

    expect(input).toHaveValue('Tech Source BD');
  });

  it('shows its error under the field and marks the field invalid', () => {
    const { input } = setup({ error: 'Choose a supplier.' });

    expect(screen.getByRole('alert')).toHaveTextContent('Choose a supplier.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('cannot be used while disabled', () => {
    const { search, input } = setup({ disabled: true });

    expect(input).toBeDisabled();
    fireEvent.click(input);
    expect(search).not.toHaveBeenCalled();
  });
});
