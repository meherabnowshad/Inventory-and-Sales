import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CancelPurchaseOrderDialog } from '../components/purchase-orders/CancelPurchaseOrderDialog';

// IMS-20: Cancel asks for confirmation first (acceptance criteria). Order does not

function setup(onConfirm = vi.fn().mockResolvedValue(undefined)) {
  const onClose = vi.fn();
  render(
    <CancelPurchaseOrderDialog poNumber="PO-2026-000777" onClose={onClose} onConfirm={onConfirm} />,
  );
  return { onClose, onConfirm };
}

describe('CancelPurchaseOrderDialog (IMS-20)', () => {
  it('names the order and says a cancelled order cannot be changed back', () => {
    setup();

    const dialog = screen.getByRole('dialog', { name: 'Cancel purchase order?' });
    expect(dialog).toHaveTextContent('PO-2026-000777');
    expect(dialog).toHaveTextContent('cannot be undone');
  });

  it('"Keep order" closes it and sends nothing', () => {
    const { onClose, onConfirm } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Keep order' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('"Cancel order" confirms once, even if it is pressed twice at once', async () => {
    const { onConfirm } = setup();

    await act(async () => {
      const button = screen.getByRole('button', { name: 'Cancel order' });
      button.click();
      button.click();
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('turns both buttons off while the cancel request runs', async () => {
    let finish: () => void = () => {};
    const { onConfirm } = setup(vi.fn().mockReturnValue(new Promise<void>((r) => (finish = r))));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Keep order' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancelling...' })).toBeDisabled();
    await act(async () => finish());
  });
});
