export const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

export function isValidRecipient(address: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(address) && address !== ZERO_ADDRESS;
}

export function validateAgreement(
  input: {
    title: string;
    seller: string;
    arbiter: string;
    buyer?: string;
    amount: number;
    deadline: string;
  },
  now = Date.now(),
) {
  if (!input.title.trim()) return "Please add a title for this agreement.";
  if (!isValidRecipient(input.seller)) return "Enter a non-zero Ethereum seller address.";
  if (input.buyer && input.buyer.toLowerCase() === input.seller.toLowerCase())
    return "The buyer and seller must be different.";
  if (input.arbiter && !isValidRecipient(input.arbiter))
    return "Enter a valid arbiter address, or leave it empty.";
  if (
    input.arbiter &&
    [input.seller, input.buyer].some((a) => a?.toLowerCase() === input.arbiter.toLowerCase())
  )
    return "The arbiter must be different from both parties.";
  if (!Number.isFinite(input.amount) || input.amount <= 0)
    return "Enter an amount greater than zero.";
  const deadline = new Date(`${input.deadline}T12:00:00`).getTime();
  if (!Number.isFinite(deadline) || deadline <= now || deadline > now + 365 * 86400000)
    return "Choose a future deadline within 365 days.";
  return "";
}

export function canRefund(deal: { status: string; role: string; date: string }, now = Date.now()) {
  return (
    deal.status === "Funded" &&
    (deal.role === "Seller" || new Date(`${deal.date}T12:00:00`).getTime() <= now)
  );
}
