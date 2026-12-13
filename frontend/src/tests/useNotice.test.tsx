import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuccessNotice } from '../components/common/SuccessNotice';
import { NOTICE_TIMEOUT_MS, useNotice } from '../hooks/useNotice';

function Harness({ initial = null }: { initial?: string | null }) {
  const { notice, showNotice, clearNotice } = useNotice(initial);
  return (
    <>
      <button type="button" onClick={() => showNotice('Saved.')}>
        save
      </button>
      <SuccessNotice message={notice} onDismiss={clearNotice} />
    </>
  );
}

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('useNotice + SuccessNotice (success messages hide themselves)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hides the message by itself after the timeout, not before', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saved.');

    advance(NOTICE_TIMEOUT_MS - 1);
    expect(screen.getByRole('status')).toBeInTheDocument();
    advance(1);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('closes at once with the close button', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('starts the time again when a new message comes, even with the same text', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    advance(NOTICE_TIMEOUT_MS - 1000);
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    advance(NOTICE_TIMEOUT_MS - 1); // the first message's timer would have fired by now
    expect(screen.getByRole('status')).toHaveTextContent('Saved.');
    advance(1);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('also hides a message passed in at the start (e.g. after saving a product)', () => {
    render(<Harness initial="Product created." />);
    expect(screen.getByRole('status')).toHaveTextContent('Product created.');
    advance(NOTICE_TIMEOUT_MS);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renders nothing without a message', () => {
    render(<Harness />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
