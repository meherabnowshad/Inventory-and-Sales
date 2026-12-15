// Database row as selected by customers.service.ts
interface CustomerRecord {
  id: bigint;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  isWalkIn: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// Shape sent to the client; BigInt id becomes a number because JSON cannot carry BigInt
export function mapCustomerToResponse(customer: CustomerRecord) {
  return {
    id: Number(customer.id),
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
    isWalkIn: customer.isWalkIn,
    isActive: customer.isActive,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
  };
}
