import {
  BrowserProvider,
  Contract,
  formatUnits,
  parseUnits,
  ZeroAddress,
  type Eip1193Provider,
} from "ethers";

export const CONTRACT_ADDRESS = "0xFaD56B0A6aac33A012Cc4952C229C3934caB73D4";
export const CHAIN_ID = 11155111;
export const EXPLORER = "https://sepolia.etherscan.io";
export const ABI = [
  "function escrowCount() view returns (uint256)",
  "function feeBps() view returns (uint16)",
  "function paused() view returns (bool)",
  "function claimable(address token,address account) view returns(uint256)",
  "function getEscrow(uint256 id) view returns(tuple(address buyer,uint8 state,uint16 feeBps,uint40 deadline,address seller,uint40 disputedAt,address arbiter,address token,uint256 amount))",
  "function createEscrow(address seller,address arbiter,address token,uint256 amount,uint256 deadline) payable returns(uint256)",
  "function release(uint256 id)",
  "function refund(uint256 id)",
  "function dispute(uint256 id)",
  "function resolve(uint256 id,uint256 toSeller)",
  "function resolveByTimeout(uint256 id)",
  "function withdraw(address token,address to)",
  "event EscrowCreated(uint256 indexed id,address indexed buyer,address indexed seller,address arbiter,address token,uint256 amount,uint256 deadline,uint16 feeBps)",
  "error ZeroAddress()",
  "error InvalidParties()",
  "error InvalidAmount()",
  "error InvalidDeadline()",
  "error WrongEthValue()",
  "error UnsupportedToken()",
  "error UnknownEscrow()",
  "error InvalidState(uint8 current)",
  "error NotAuthorized()",
  "error DeadlineNotReached()",
  "error NoArbiter()",
  "error InvalidResolution()",
  "error ArbiterTimeoutNotReached()",
  "error NothingToWithdraw()",
  "error TransferFailed()",
  "error EnforcedPause()",
];
export const TOKEN_ABI = [
  "function symbol() view returns(string)",
  "function decimals() view returns(uint8)",
  "function allowance(address owner,address spender) view returns(uint256)",
  "function approve(address spender,uint256 amount) returns(bool)",
];
export type InjectedWallet = Eip1193Provider & {
  on?: (name: string, fn: () => void) => void;
  removeListener?: (name: string, fn: () => void) => void;
};
export function injectedWallet() {
  return (window as unknown as { ethereum?: InjectedWallet }).ethereum;
}
export type LiveDeal = {
  id: number;
  buyer: string;
  seller: string;
  arbiter: string;
  token: string;
  amount: bigint;
  state: number;
  deadline: number;
  disputedAt: number;
  feeBps: number;
};
export type Asset = { address: string; symbol: string; decimals: number; claimable: bigint };
export const STATES = ["Unknown", "Funded", "Disputed", "Released", "Refunded", "Resolved"];
export const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const shorten = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const amountText = (amount: bigint, decimals: number) => formatUnits(amount, decimals);
export function parseAmount(value: string, decimals: number) {
  if (!/^(\d+)(\.\d+)?$/.test(value)) throw new Error("Enter a valid positive token amount.");
  const n = parseUnits(value, decimals);
  if (n <= 0n) throw new Error("Amount must be greater than zero.");
  return n;
}
export function roleFor(d: LiveDeal, account: string) {
  return sameAddress(d.buyer, account)
    ? "Buyer"
    : sameAddress(d.seller, account)
      ? "Seller"
      : "Arbiter";
}
export function allowedActions(d: LiveDeal, account: string, now: number) {
  const role = roleFor(d, account);
  const party = sameAddress(d.buyer, account) || sameAddress(d.seller, account);
  return {
    release: d.state === 1 && sameAddress(d.buyer, account),
    refund:
      d.state === 1 &&
      (sameAddress(d.seller, account) || (sameAddress(d.buyer, account) && now >= d.deadline)),
    dispute: d.state === 1 && party && !sameAddress(d.arbiter, ZeroAddress),
    resolve: d.state === 2 && sameAddress(d.arbiter, account),
    timeout: d.state === 2 && now >= d.disputedAt + 30 * 86400,
    role,
  };
}
export async function tokenMetadata(provider: BrowserProvider, address: string): Promise<Asset> {
  if (sameAddress(address, ZeroAddress))
    return { address: ZeroAddress, symbol: "ETH", decimals: 18, claimable: 0n };
  const token = new Contract(address, TOKEN_ABI, provider);
  const [symbol, decimals] = await Promise.all([token.symbol(), token.decimals()]);
  return { address, symbol: String(symbol), decimals: Number(decimals), claimable: 0n };
}
export function readableError(error: unknown) {
  const e = error as {
    code?: string | number;
    shortMessage?: string;
    message?: string;
    reason?: string;
    info?: { error?: { code?: number } };
  };
  if (e.code === 4001 || e.code === "ACTION_REJECTED" || e.info?.error?.code === 4001)
    return "Request cancelled in your wallet. Earlier confirmed transactions, if any, remain on-chain.";
  return (
    e.reason ||
    e.shortMessage ||
    e.message ||
    "The request failed. Check your wallet and try again."
  );
}
export async function loadAccount(
  provider: BrowserProvider,
  account: string,
  progress: (text: string) => void,
) {
  if ((await provider.send("eth_chainId", [])) !== "0xaa36a7")
    throw new Error("Switch your wallet to Sepolia (chain ID 11155111).");
  if ((await provider.getCode(CONTRACT_ADDRESS)) === "0x")
    throw new Error("No contract found at the configured Sepolia address.");
  const contract = new Contract(CONTRACT_ADDRESS, ABI, provider);
  const [count, feeBps, paused] = await Promise.all([
    contract.escrowCount(),
    contract.feeBps(),
    contract.paused(),
  ]);
  if (count > 10000n)
    throw new Error(
      "This deployment has more than 10,000 escrows and needs an indexer for discovery. No partial totals are shown.",
    );
  const all: LiveDeal[] = [];
  for (let start = Number(count); start > 0; start -= 20) {
    progress(`Reading escrows ${Math.max(1, start - 19)}–${start} of ${count}…`);
    const batch = await Promise.all(
      Array.from({ length: Math.min(20, start) }, async (_, i) => {
        const id = start - i;
        const d = await contract.getEscrow(id);
        return {
          id,
          buyer: d.buyer,
          seller: d.seller,
          arbiter: d.arbiter,
          token: d.token,
          amount: BigInt(d.amount),
          state: Number(d.state),
          deadline: Number(d.deadline),
          disputedAt: Number(d.disputedAt),
          feeBps: Number(d.feeBps),
        };
      }),
    );
    all.push(...batch);
  }
  const tokens = [
    ...new Set([ZeroAddress, ...all.map((d) => d.token)].map((a) => a.toLowerCase())),
  ];
  const assets: Asset[] = [];
  for (const token of tokens) {
    const meta = await tokenMetadata(provider, token);
    assets.push({ ...meta, claimable: BigInt(await contract.claimable(token, account)) });
  }
  return {
    deals: all.filter((d) => [d.buyer, d.seller, d.arbiter].some((a) => sameAddress(a, account))),
    assets,
    feeBps: Number(feeBps),
    paused: Boolean(paused),
  };
}
