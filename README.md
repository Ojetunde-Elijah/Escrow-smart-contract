# Pact escrow frontend

React + Vite frontend for the supplied multi-deal Escrow contract.

## Run locally

Install Node.js 22 and pnpm, then run:

```sh
pnpm install
pnpm dev
```

Open the URL Vite prints in a browser with MetaMask, Rabby, or another injected Ethereum wallet.
In Figma Make, the preview server is managed automatically.

## Connect to the deployment

- Network: **Sepolia**
- Chain ID: **11155111** (`0xaa36a7`)
- Contract: `0xFaD56B0A6aac33A012Cc4952C229C3934caB73D4`
- Explorer: https://sepolia.etherscan.io/address/0xFaD56B0A6aac33A012Cc4952C229C3934caB73D4

Click **Connect wallet**. The app requests Sepolia if the wallet is on another network.
Chain ID 31337 is for a local Hardhat network; it is not used by this deployment.
Use Sepolia test assets only, including test ETH for gas.

Reads and transactions use the connected wallet's RPC provider. No Alchemy key,
private key, seed phrase, environment variables, or backend are needed.
If the embedded preview cannot detect your wallet, open the app in a standalone
browser tab or run locally.

The app checks for deployed bytecode and calls the supplied contract ABI after
connection. It lists agreements where the account is buyer, seller, or arbiter,
and reads claimable balances per token. Refresh to fetch updates made elsewhere.

ETH funding takes one transaction. ERC-20 funding may take two: exact-amount
approval, then escrow creation. Tokens requiring an allowance reset must have
their existing allowance revoked in the wallet first. Settlement credits a
balance; withdrawal is a separate transaction. Token amounts use bigint rather
than floating-point numbers. No fiat prices are assumed.

The contract does not store titles/descriptions. The transactions page tracks
submissions from the current session and links to Etherscan for durable history.
Discovery enumerates contract escrows, with a 10,000-escrow guard; larger
deployments need an indexer. Every encountered token must expose ERC-20
`symbol()` and `decimals()` for this UI to display and transact in human units.

**Explore demo** switches to a clearly labelled, session-only preview. Demo
actions never submit blockchain transactions.

The supplied contract is not independently audited. Fee-on-transfer tokens are
rejected by the contract, and rebasing/restricted tokens can be incompatible.

## Checks

```sh
node --experimental-strip-types --test src/escrow.test.ts src/web3.test.ts
pnpm exec tsc --noEmit
pnpm build
```

Wallet signing and live network execution require manual verification with a
browser wallet. Unit tests use a mock ABI-compatible provider; they do not
establish that the deployed bytecode matches the supplied Solidity source.
"# Escrow-smart-contract" 
