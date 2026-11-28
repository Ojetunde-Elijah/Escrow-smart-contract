import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BrowserProvider, Contract, ZeroAddress } from "ethers";
import { Icon, type IconName } from "./Icons";
import { isValidRecipient } from "./escrow";
import {
  ABI,
  TOKEN_ABI,
  CONTRACT_ADDRESS,
  EXPLORER,
  injectedWallet,
  loadAccount,
  tokenMetadata,
  allowedActions,
  roleFor,
  sameAddress,
  shorten,
  amountText,
  parseAmount,
  readableError,
  STATES,
  type Asset,
  type LiveDeal,
} from "./web3";

type Receipt = { hash: string; title: string; time: string; confirmed: boolean };
type CreateInput = {
  seller: string;
  arbiter: string;
  token: string;
  amount: string;
  deadline: string;
};
export default function LiveApp({ onDemo }: { onDemo: () => void }) {
  const [page, setPage] = useState("Overview");
  const [account, setAccount] = useState("");
  const [data, setData] = useState<{
    deals: LiveDeal[];
    assets: Asset[];
    feeBps: number;
    paused: boolean;
  } | null>(null);
  const [loading, setLoading] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [txHash, setTxHash] = useState("");
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All escrows");
  const [modal, setModal] = useState<"create" | "withdraw" | "guide" | null>(null);
  const [selected, setSelected] = useState<LiveDeal | null>(null);
  const [destination, setDestination] = useState("");
  const [withdrawAsset, setWithdrawAsset] = useState(ZeroAddress);
  const [split, setSplit] = useState("");
  const [mobile, setMobile] = useState(false);
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));
  const provider = useRef<BrowserProvider | null>(null);
  const generation = useRef(0);
  const busy = useRef(false);
  const pickAccount = useRef(false);
  const dialog = useRef<HTMLElement>(null);
  const reset = useCallback(() => {
    generation.current++;
    setAccount("");
    setData(null);
    setSelected(null);
    setModal(null);
    setLoading("");
    setError("Wallet account or network changed. Reconnect to load Sepolia data.");
  }, []);
  useEffect(() => {
    const eth = injectedWallet();
    eth?.on?.("accountsChanged", reset);
    eth?.on?.("chainChanged", reset);
    return () => {
      eth?.removeListener?.("accountsChanged", reset);
      eth?.removeListener?.("chainChanged", reset);
    };
  }, [reset]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15000);
    return () => clearInterval(timer);
  }, []);
  const dialogOpen = !!(modal || selected);
  useEffect(() => {
    if (!dialogOpen) return;
    const prev = document.activeElement as HTMLElement;
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const nodes = () =>
      Array.from(
        dialog.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input,select,a[href]",
        ) ?? [],
      );
    nodes()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy.current) {
        setModal(null);
        setSelected(null);
      }
      if (e.key === "Tab") {
        const n = nodes();
        if (e.shiftKey && document.activeElement === n[0]) {
          e.preventDefault();
          n.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === n.at(-1)) {
          e.preventDefault();
          n[0]?.focus();
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = old;
      window.removeEventListener("keydown", key);
      prev?.focus();
    };
  }, [dialogOpen]);
  const refresh = async (p = provider.current, address = account) => {
    if (!p || !address) return;
    const version = ++generation.current;
    setLoading("Reading Sepolia contract…");
    setError("");
    try {
      const next = await loadAccount(p, address, (text) => {
        if (version === generation.current) setLoading(text);
      });
      if (version === generation.current) {
        setData(next);
        setSelected((old) => (old ? (next.deals.find((d) => d.id === old.id) ?? null) : null));
      }
    } catch (e) {
      if (version === generation.current) {
        setData(null);
        setError(readableError(e));
      }
    } finally {
      if (version === generation.current) setLoading("");
    }
  };
  const connect = async (choose = false) => {
    setError("");
    setLoading("Waiting for wallet…");
    try {
      const eth = injectedWallet();
      if (!eth)
        throw new Error(
          "No browser wallet found. Open this app in a browser with MetaMask or Rabby installed. If the embedded preview cannot access it, open the app in a standalone browser tab.",
        );
      if (choose || pickAccount.current) {
        // Re-opens the wallet's account picker instead of silently reusing the last account.
        try {
          await eth.request({
            method: "wallet_requestPermissions",
            params: [{ eth_accounts: {} }],
          });
        } catch (e) {
          const code = (e as { code?: number }).code;
          // -32601 / -32602: wallet doesn't support the picker; fall back to a normal connect.
          if (code !== -32601 && code !== -32602) throw e;
        }
      }
      pickAccount.current = false;
      await eth.request({ method: "eth_requestAccounts" });
      const chain = await eth.request({ method: "eth_chainId" });
      if (chain !== "0xaa36a7")
        await eth.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: "0xaa36a7" }],
        });
      const p = new BrowserProvider(eth);
      provider.current = p;
      const signer = await p.getSigner();
      const address = await signer.getAddress();
      setAccount(address);
      setDestination(address);
      await refresh(p, address);
    } catch (e) {
      setLoading("");
      setError(readableError(e));
    }
  };
  const signerContract = async () => {
    const p = provider.current;
    if (!p || !account) throw new Error("Connect your wallet first.");
    if ((await p.send("eth_chainId", [])) !== "0xaa36a7")
      throw new Error("Switch to Sepolia before sending a transaction.");
    const signer = await p.getSigner();
    if (!sameAddress(await signer.getAddress(), account))
      throw new Error("Your wallet account changed. Reconnect before continuing.");
    return new Contract(CONTRACT_ADDRESS, ABI, signer);
  };
  const run = async (
    title: string,
    action: (
      wait: (tx: { hash: string; wait: () => Promise<unknown> }, label: string) => Promise<void>,
    ) => Promise<void>,
  ) => {
    if (busy.current) return;
    busy.current = true;
    setError("");
    setPending(title);
    setTxHash("");
    const version = generation.current;
    const wait = async (tx: { hash: string; wait: () => Promise<unknown> }, label: string) => {
      setTxHash(tx.hash);
      setPending(`${label}: waiting for confirmation…`);
      setReceipts((r) => [
        { hash: tx.hash, title: label, time: new Date().toLocaleTimeString(), confirmed: false },
        ...r,
      ]);
      await tx.wait();
      setReceipts((r) => r.map((v) => (v.hash === tx.hash ? { ...v, confirmed: true } : v)));
      if (version !== generation.current)
        throw new Error(
          "Wallet changed during the transaction. Check its explorer link and reconnect to refresh.",
        );
    };
    try {
      await action(wait);
      setModal(null);
      setSelected(null);
      setPending("");
      await refresh();
    } catch (e) {
      setError(readableError(e));
    } finally {
      busy.current = false;
      setPending("");
    }
  };
  const create = (input: CreateInput) =>
    run("Check the transaction in your wallet", async (wait) => {
      if (!isValidRecipient(input.seller) || sameAddress(input.seller, account))
        throw new Error("Enter a valid seller address different from your wallet.");
      if (
        input.arbiter &&
        (!isValidRecipient(input.arbiter) ||
          sameAddress(input.arbiter, input.seller) ||
          sameAddress(input.arbiter, account))
      )
        throw new Error("The arbiter must be a valid address different from both parties.");
      if (!sameAddress(input.token, ZeroAddress) && !isValidRecipient(input.token))
        throw new Error("Enter a valid ERC-20 contract address.");
      const deadline = Math.floor(new Date(`${input.deadline}T12:00:00`).getTime() / 1000);
      const time = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(deadline) || deadline <= time || deadline > time + 365 * 86400)
        throw new Error("Deadline must be in the future and within 365 days.");
      const c = await signerContract();
      const meta = await tokenMetadata(provider.current!, input.token);
      const amount = parseAmount(input.amount, meta.decimals);
      if (!sameAddress(input.token, ZeroAddress)) {
        const token = new Contract(input.token, TOKEN_ABI, c.runner);
        if ((await token.allowance(account, CONTRACT_ADDRESS)) < amount) {
          setPending("Approve the exact token allowance in your wallet");
          await wait(await token.approve(CONTRACT_ADDRESS, amount), `Approve ${meta.symbol}`);
        }
      }
      const fresh = await signerContract();
      setPending("Confirm create & fund in your wallet");
      await wait(
        await fresh.createEscrow(
          input.seller,
          input.arbiter || ZeroAddress,
          input.token,
          amount,
          deadline,
          { value: sameAddress(input.token, ZeroAddress) ? amount : 0n },
        ),
        "Create & fund escrow",
      );
    });
  const act = (action: "release" | "refund" | "dispute" | "resolve" | "timeout") => {
    if (!selected) return;
    const deal = selected;
    return run(`${action}: confirm in your wallet`, async (wait) => {
      const allowed = allowedActions(deal, account, Math.floor(Date.now() / 1000));
      if (!allowed[action])
        throw new Error(
          "This action is not available for this account or deadline. Refresh and try again.",
        );
      const c = await signerContract();
      let tx;
      if (action === "resolve") {
        const decimals = data!.assets.find((a) => sameAddress(a.address, deal.token))!.decimals;
        const amount = split === "0" ? 0n : parseAmount(split, decimals);
        if (amount > deal.amount)
          throw new Error("Seller allocation cannot exceed the escrow amount.");
        tx = await c.resolve(deal.id, amount);
      } else tx = await c[action === "timeout" ? "resolveByTimeout" : action](deal.id);
      await wait(tx, `${action} escrow #${deal.id}`);
    });
  };
  const assets = data?.assets ?? [];
  const deals = data?.deals ?? [];
  const active = deals.filter((d) => d.state === 1);
  const disputed = deals.filter((d) => d.state === 2);
  const visible = deals.filter(
    (d) =>
      (page !== "Disputes" || d.state === 2) &&
      (filter === "All escrows" ||
        (filter === "Active"
          ? d.state === 1
          : filter === "Completed"
            ? d.state >= 3
            : d.state === 2)) &&
      `${d.id} ${d.buyer} ${d.seller} ${d.arbiter}`.toLowerCase().includes(search.toLowerCase()),
  );
  const assetFor = (d: LiveDeal) => assets.find((a) => sameAddress(a.address, d.token));
  const amount = (d: LiveDeal) => {
    const a = assetFor(d);
    return a ? `${amountText(d.amount, a.decimals)} ${a.symbol}` : "—";
  };
  const totals = (list: LiveDeal[]) =>
    assets
      .map((a) => ({
        asset: a,
        value: list
          .filter((d) => sameAddress(d.token, a.address))
          .reduce((s, d) => s + d.amount, 0n),
      }))
      .filter((a) => a.value > 0n);
  const nav = (p: string) => {
    setPage(p);
    setFilter("All escrows");
    setSearch("");
    setMobile(false);
  };
  const requireAccount = (m: "create" | "withdraw") => {
    setError("");
    if (!account || !data) {
      void connect();
      return;
    }
    setModal(m);
  };
  const summary = (items: { asset: Asset; value: bigint }[]) =>
    items.length ? (
      items.map(({ asset, value }) => (
        <div key={asset.address} className="live-total">
          {amountText(value, asset.decimals)} <small>{asset.symbol}</small>
        </div>
      ))
    ) : (
      <div className="live-total">
        {data ? "0" : "—"} <small>ETH</small>
      </div>
    );
  const actions = selected ? allowedActions(selected, account, now) : null;
  const txList = (limit?: number) =>
    receipts.slice(0, limit).map((r, i) => (
      <a
        className="transaction-row live-transaction"
        key={`${r.hash}-${i}`}
        href={`${EXPLORER}/tx/${r.hash}`}
        target="_blank"
        rel="noreferrer"
      >
        <span className="activity-icon purple">
          <Icon name={r.confirmed ? "check" : "clock"} size={16} />
        </span>
        <div>
          <b>{r.title}</b>
          <p>
            {shorten(r.hash)} · {r.time}
          </p>
        </div>
        <span>{r.confirmed ? "Confirmed" : "Submitted · check explorer"}</span>
        <Icon name="external" size={14} />
      </a>
    ));
  return (
    <div className="app-shell live-app">
      {mobile && <div className="nav-scrim" onClick={() => setMobile(false)} />}
      <aside className={`sidebar ${mobile ? "open" : ""}`}>
        <a
          href="#"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            nav("Overview");
          }}
        >
          <span className="brand-mark">
            <span />
            <span />
          </span>
          pact<span className="brand-period">.</span>
        </a>
        <div className="workspace">
          <span className="workspace-icon">S</span>
          <div>
            Sepolia workspace<small>Live smart contract</small>
          </div>
          <span className="live-dot" />
        </div>
        <p className="nav-label">WORKSPACE</p>
        <nav>
          {(
            [
              ["Overview", "grid"],
              ["My escrows", "layers"],
              ["Transactions", "arrows"],
              ["Disputes", "shield"],
            ] as [string, IconName][]
          ).map(([p, icon]) => (
            <button
              key={p}
              className={`nav-item ${page === p ? "active" : ""}`}
              onClick={() => nav(p)}
            >
              <Icon name={icon} />
              {p}
              {p === "Disputes" && disputed.length > 0 && (
                <span className="nav-count">{disputed.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button
            className={`nav-item ${page === "Settings" ? "active" : ""}`}
            onClick={() => nav("Settings")}
          >
            <Icon name="settings" />
            Connection settings
          </button>
          <button className="nav-item" onClick={() => setModal("guide")}>
            <Icon name="book" />
            How escrow works
          </button>
          <div className="help-card">
            <span className="help-symbol">
              <Icon name="shield" size={19} />
            </span>
            <h4>Test with confidence.</h4>
            <p>Use Sepolia test ETH only. This contract is not independently audited.</p>
            <button onClick={onDemo} disabled={!!pending}>
              Explore the demo
              <Icon name="arrow" size={16} />
            </button>
          </div>
          <a
            className="sidebar-footer"
            href={`${EXPLORER}/address/${CONTRACT_ADDRESS}`}
            target="_blank"
            rel="noreferrer"
          >
            <span className="live-dot" />
            View deployed contract
            <Icon name="external" size={12} />
          </a>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="mobile-toggle icon-button"
              aria-label="Toggle navigation"
              onClick={() => setMobile(!mobile)}
            >
              <Icon name="menu" />
            </button>
            <span>Workspace</span>
            <Icon name="chevron" size={12} />
            <b>{page}</b>
          </div>
          <div className="topbar-actions">
            <span className="network">
              <span className="live-dot" />
              Sepolia · 11155111
            </span>
            <button
              className="wallet-button"
              disabled={!!loading || !!pending}
              onClick={() => (account ? nav("Settings") : void connect())}
            >
              <Icon name="wallet" size={17} />
              {account ? shorten(account) : "Connect wallet"}
              <Icon name="chevron" size={12} />
            </button>
          </div>
        </header>
        <main>
          <div className="page-heading">
            <div>
              <div className="eyebrow">YOUR AGREEMENTS. ON CHAIN.</div>
              <h1>{page === "Overview" ? "Good things start with trust." : page}</h1>
              <p>
                {account
                  ? "Your Sepolia escrows, read directly from the deployed contract."
                  : "Connect your wallet to manage your Sepolia escrows."}
              </p>
            </div>
            <div className="live-heading-buttons">
              {account && (
                <button
                  className="secondary-button"
                  disabled={!!loading || !!pending}
                  onClick={() => void refresh()}
                >
                  Refresh
                </button>
              )}
              <button
                className="primary-button"
                disabled={!!loading || !!pending || data?.paused}
                onClick={() => requireAccount("create")}
              >
                <Icon name="plus" size={17} />
                Create escrow
              </button>
            </div>
          </div>
          {error && (
            <div className="live-error" role="alert">
              <Icon name="help" size={19} />
              <span>{error}</span>
              <button
                className="icon-button"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <Icon name="close" size={15} />
              </button>
            </div>
          )}
          {loading && (
            <div className="live-banner" role="status">
              <span className="spinner" />
              {loading}
            </div>
          )}
          {pending && (
            <div className="live-banner" role="status">
              <span className="spinner" />
              {pending}
              {txHash && (
                <a href={`${EXPLORER}/tx/${txHash}`} target="_blank" rel="noreferrer">
                  View transaction
                  <Icon name="external" size={13} />
                </a>
              )}
            </div>
          )}
          {data?.paused && (
            <div className="live-banner">
              New escrows are paused by the contract owner. Existing settlements and withdrawals
              remain available.
            </div>
          )}
          {page === "Overview" && (
            <>
              <section className="hero live-hero">
                <div className="hero-content">
                  <span className="hero-kicker">
                    <Icon name="shield" size={14} />
                    BUILT ON TRUST. BACKED BY CODE.
                  </span>
                  <h2>
                    Your agreements.
                    <br />A safer way to pay.
                  </h2>
                  <p>
                    Funds stay in the contract until the deal is settled.
                    <br />
                    Your wallet. Your decisions.
                  </p>
                  <button onClick={() => setModal("guide")}>
                    Meet your new peace of mind
                    <Icon name="arrow" size={17} />
                  </button>
                </div>
                <div className="live-hero-graphic" aria-hidden="true">
                  <div className="live-shield">
                    <Icon name="shield" size={102} />
                  </div>
                  <span className="live-protected">
                    <Icon name="check" size={13} />
                    Protected by smart contracts
                  </span>
                </div>
              </section>
              <section className="stats-grid">
                <LiveStat label="Your active escrow value" icon="layers">
                  {summary(totals(active))}
                  <p>Exact token balances · no USD estimate</p>
                </LiveStat>
                <LiveStat label="Active escrows" icon="shield">
                  <div className="live-total">
                    {data ? String(active.length).padStart(2, "0") : "—"}
                  </div>
                  <p>
                    {active.filter((d) => sameAddress(d.buyer, account)).length} as buyer ·{" "}
                    {active.filter((d) => sameAddress(d.seller, account)).length} as seller
                  </p>
                </LiveStat>
                <LiveStat label="Available to withdraw" icon="wallet">
                  {summary(
                    assets
                      .filter((a) => a.claimable > 0n)
                      .map((a) => ({ asset: a, value: a.claimable })),
                  )}
                  <button
                    className="text-button"
                    disabled={!data || !!pending || !assets.some((a) => a.claimable > 0n)}
                    onClick={() => {
                      setWithdrawAsset(
                        assets.find((a) => a.claimable > 0n)?.address ?? ZeroAddress,
                      );
                      requireAccount("withdraw");
                    }}
                  >
                    Withdraw funds
                    <Icon name="arrow" size={14} />
                  </button>
                </LiveStat>
              </section>
            </>
          )}
          {["Overview", "My escrows", "Disputes"].includes(page) && (
            <section className="panel escrow-panel">
              <div className="panel-heading">
                <div>
                  <h3>
                    {page === "Disputes" ? "Open disputes" : "Your escrows"}
                    <span className="count-badge">{visible.length}</span>
                  </h3>
                  <p>Buyer, seller, and arbiter agreements for your connected account.</p>
                </div>
                <a
                  className="text-button"
                  href={`${EXPLORER}/address/${CONTRACT_ADDRESS}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Contract
                  <Icon name="external" size={13} />
                </a>
              </div>
              <div className="table-toolbar">
                <div className="tabs">
                  {["All escrows", "Active", "Completed", "Disputed"].map((f) => (
                    <button
                      key={f}
                      className={f === filter ? "selected" : ""}
                      onClick={() => setFilter(f)}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                <label className="search">
                  <Icon name="search" size={14} />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ID or wallet address…"
                    aria-label="Search escrows"
                  />
                </label>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Escrow / counterparty</th>
                      <th>Amount</th>
                      <th>Your role</th>
                      <th>Status</th>
                      <th>Deadline</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((d) => (
                      <tr
                        key={d.id}
                        tabIndex={0}
                        onClick={() => {
                          setSelected(d);
                          setSplit("");
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            setSelected(d);
                            setSplit("");
                          }
                        }}
                      >
                        <td>
                          <div className="deal-name">
                            <span className="deal-avatar purple">#{d.id}</span>
                            <div>
                              <b>Escrow #{d.id}</b>
                              <small>
                                {shorten(sameAddress(d.buyer, account) ? d.seller : d.buyer)}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td>
                          <strong className="deal-amount">{amount(d)}</strong>
                        </td>
                        <td>
                          <span className="role">{roleFor(d, account)}</span>
                        </td>
                        <td>
                          <span className={`status ${STATES[d.state].toLowerCase()}`}>
                            <i />
                            {STATES[d.state]}
                          </span>
                        </td>
                        <td className="deadline">
                          {new Date(d.deadline * 1000).toLocaleDateString()}
                          <small>
                            {new Date(d.deadline * 1000).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </small>
                        </td>
                        <td>
                          <Icon name="chevron" size={14} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!visible.length && (
                  <div className="empty-state">
                    <Icon name={account ? "layers" : "wallet"} size={32} />
                    <h3>
                      {!account
                        ? "Your wallet is your workspace."
                        : loading
                          ? "Loading your agreements…"
                          : data
                            ? "No escrows here yet."
                            : "Unable to load escrows."}
                    </h3>
                    <p>
                      {!account
                        ? "Connect on Sepolia to see your real agreements and balances."
                        : data
                          ? "Create a new escrow or try a different filter."
                          : "Connect or refresh to read the contract. No sample balances are shown."}
                    </p>
                    <button
                      className="primary-button"
                      disabled={!!loading || !!pending}
                      onClick={() => (account && data ? requireAccount("create") : void connect())}
                    >
                      {account && data ? "Create escrow" : "Connect wallet"}
                      <Icon name="arrow" size={16} />
                    </button>
                  </div>
                )}
              </div>
              <div className="table-footer">
                <span>
                  {data
                    ? `${visible.length} matching escrows · fee for new deals ${(data.feeBps / 100).toFixed(2)}%`
                    : "Waiting for verified contract data"}
                </span>
                <span className="table-footer-note">
                  <Icon name="shield" size={13} />
                  Sepolia testnet
                </span>
              </div>
            </section>
          )}
          {page === "Overview" && (
            <section className="panel live-activity">
              <div className="panel-heading">
                <div>
                  <h3>Session transactions</h3>
                  <p>
                    Transactions submitted here. History is cleared on refresh; on-chain state is
                    not.
                  </p>
                </div>
                <button className="text-button" onClick={() => nav("Transactions")}>
                  View all
                  <Icon name="arrow" size={14} />
                </button>
              </div>
              {receipts.length ? (
                txList(3)
              ) : (
                <p className="live-no-transactions">
                  Your submitted transactions and explorer links will appear here.
                </p>
              )}
            </section>
          )}
          {page === "Transactions" && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h3>Session transactions</h3>
                  <p>
                    Submitted from this app during this session. Use Etherscan for historical wallet
                    activity.
                  </p>
                </div>
                {account && (
                  <a
                    className="text-button"
                    href={`${EXPLORER}/address/${account}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Wallet history
                    <Icon name="external" size={14} />
                  </a>
                )}
              </div>
              {receipts.length ? (
                txList()
              ) : (
                <div className="empty-state">
                  <Icon name="arrows" size={28} />
                  <h3>No transactions this session.</h3>
                  <p>Confirmed actions will appear here with their transaction hashes.</p>
                </div>
              )}
            </section>
          )}
          {page === "Settings" && (
            <section className="panel settings-panel">
              <h3>Sepolia connection</h3>
              <div className="setting-row">
                <div>
                  <b>Network</b>
                  <p>
                    Sepolia · chain ID 11155111 (0xaa36a7)
                    <br />
                    31337 belongs to a local Hardhat network, not this deployment.
                  </p>
                </div>
                <span className="demo-badge">Testnet</span>
              </div>
              <div className="setting-row">
                <div>
                  <b>Escrow contract</b>
                  <p>
                    <a
                      href={`${EXPLORER}/address/${CONTRACT_ADDRESS}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {CONTRACT_ADDRESS} ↗
                    </a>
                  </p>
                </div>
              </div>
              <div className="setting-row">
                <div>
                  <b>Wallet</b>
                  <p>{account || "No wallet connected"}</p>
                </div>
                <button
                  className="secondary-button"
                  disabled={!!pending || !!loading}
                  onClick={() => {
                    if (account) {
                      reset();
                      setError("");
                      pickAccount.current = true;
                      // Best effort: drop this site's wallet permission (MetaMask supports it).
                      void injectedWallet()
                        ?.request({
                          method: "wallet_revokePermissions",
                          params: [{ eth_accounts: {} }],
                        })
                        .catch(() => {});
                    } else void connect(true);
                  }}
                >
                  {account ? "Disconnect" : "Connect wallet"}
                </button>
                {account && (
                  <button
                    className="secondary-button"
                    disabled={!!pending || !!loading}
                    onClick={() => void connect(true)}
                  >
                    Switch wallet
                  </button>
                )}
              </div>
              <div className="setting-row">
                <div>
                  <b>RPC & privacy</b>
                  <p>
                    Reads and signed transactions use your browser wallet’s Sepolia provider. Your
                    Alchemy credential is not stored in this app or exposed in its bundle.
                  </p>
                </div>
              </div>
              <p className="settings-note">
                ETH and ERC-20 amounts are read on-chain. The contract does not store agreement
                titles or descriptions. Token approval and escrow creation are separate
                transactions. Withdrawals remain available when creation is paused.
              </p>
            </section>
          )}
          <footer className="main-footer">
            <span>
              <Icon name="shield" size={14} />
              Less uncertainty. More possibility.
            </span>
            <div>
              <span className="demo-badge">Sepolia · test assets only</span>
              <button onClick={onDemo} disabled={!!pending}>
                Explore demo
              </button>
              <span>Pact v1.0</span>
            </div>
          </footer>
        </main>
      </div>
      {dialogOpen && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !pending) {
              setModal(null);
              setSelected(null);
            }
          }}
        >
          <section
            className="modal live-modal"
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-label={
              selected
                ? `Escrow ${selected.id}`
                : modal === "create"
                  ? "Create escrow"
                  : modal === "withdraw"
                    ? "Withdraw funds"
                    : "How escrow works"
            }
          >
            <button
              className="modal-close icon-button"
              aria-label="Close dialog"
              disabled={!!pending}
              onClick={() => {
                setModal(null);
                setSelected(null);
              }}
            >
              <Icon name="close" />
            </button>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {pending && (
              <p className="live-banner" role="status">
                <span className="spinner" />
                {pending}
              </p>
            )}
            {txHash && (
              <a
                className="text-button live-tx-link"
                href={`${EXPLORER}/tx/${txHash}`}
                target="_blank"
                rel="noreferrer"
              >
                View latest transaction
                <Icon name="external" size={13} />
              </a>
            )}
            {modal === "create" && (
              <LiveCreate onSubmit={create} disabled={!!pending} fee={data?.feeBps ?? 0} />
            )}
            {modal === "withdraw" && (
              <>
                <span className="modal-symbol">
                  <Icon name="wallet" size={25} />
                </span>
                <h2>Make it yours.</h2>
                <p className="modal-description">
                  Withdraw the full claimable balance of one token. This sends a real Sepolia
                  transaction.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run("Confirm withdrawal in your wallet", async (wait) => {
                      if (!isValidRecipient(destination))
                        throw new Error("Enter a valid, non-zero destination address.");
                      const a = assets.find((a) => sameAddress(a.address, withdrawAsset));
                      if (!a || a.claimable === 0n)
                        throw new Error("No claimable balance for this asset.");
                      const c = await signerContract();
                      await wait(await c.withdraw(a.address, destination), `Withdraw ${a.symbol}`);
                    });
                  }}
                >
                  <fieldset disabled={!!pending}>
                    <label className="form-label">
                      Asset
                      <select
                        value={withdrawAsset}
                        onChange={(e) => setWithdrawAsset(e.target.value)}
                      >
                        {assets.map((a) => (
                          <option key={a.address} value={a.address}>
                            {a.symbol} · {amountText(a.claimable, a.decimals)} available
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="form-label">
                      Destination address
                      <input
                        required
                        pattern="0x[a-fA-F0-9]{40}"
                        value={destination}
                        onChange={(e) => setDestination(e.target.value)}
                      />
                    </label>
                    <button className="primary-button full-width">
                      Withdraw full token balance
                      <Icon name="arrow" size={16} />
                    </button>
                  </fieldset>
                </form>
              </>
            )}
            {selected && actions && (
              <>
                <span className="detail-id">SEPOLIA ESCROW #{selected.id}</span>
                <h2>Escrow #{selected.id}</h2>
                <div className="detail-sub">
                  <span className={`status ${STATES[selected.state].toLowerCase()}`}>
                    <i />
                    {STATES[selected.state]}
                  </span>
                  <span>You are the {actions.role.toLowerCase()}</span>
                </div>
                <div className="detail-amount live-detail-amount">{amount(selected)}</div>
                <div className="live-detail-addresses">
                  {[
                    ["Buyer", selected.buyer],
                    ["Seller", selected.seller],
                    ["Arbiter", selected.arbiter],
                    ["Token", selected.token],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <b>{label}</b>
                      {sameAddress(value, ZeroAddress) ? (
                        <span>{label === "Token" ? "Native ETH" : "None"}</span>
                      ) : (
                        <a href={`${EXPLORER}/address/${value}`} target="_blank" rel="noreferrer">
                          {value}
                          <Icon name="external" size={11} />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
                <dl className="detail-grid">
                  <div>
                    <dt>Deadline</dt>
                    <dd>{new Date(selected.deadline * 1000).toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Snapshotted seller fee</dt>
                    <dd>{(selected.feeBps / 100).toFixed(2)}%</dd>
                  </div>
                </dl>
                <fieldset disabled={!!pending}>
                  <div className="button-row">
                    {actions.release && (
                      <button className="primary-button" onClick={() => void act("release")}>
                        Release to seller
                      </button>
                    )}
                    {actions.refund && (
                      <button className="secondary-button" onClick={() => void act("refund")}>
                        Refund buyer
                      </button>
                    )}
                    {actions.dispute && (
                      <button className="secondary-button" onClick={() => void act("dispute")}>
                        Open dispute
                      </button>
                    )}
                  </div>
                  {actions.resolve && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void act("resolve");
                      }}
                    >
                      <label className="form-label">
                        Gross seller allocation ({assetFor(selected)?.symbol})
                        <input
                          value={split}
                          onChange={(e) => setSplit(e.target.value)}
                          required
                          placeholder={`0 to ${amountText(selected.amount, assetFor(selected)!.decimals)}`}
                          inputMode="decimal"
                        />
                      </label>
                      <p className="demo-footnote">
                        The remainder is credited to the buyer. Fees are deducted only from the
                        seller allocation.
                      </p>
                      <button className="primary-button full-width">Resolve dispute</button>
                    </form>
                  )}
                  {actions.timeout && (
                    <button
                      className="secondary-button full-width"
                      onClick={() => void act("timeout")}
                    >
                      Resolve by 30-day timeout · 50/50
                    </button>
                  )}
                </fieldset>
                {selected.state === 2 && (
                  <p className="modal-description">
                    Arbiter timeout:{" "}
                    {new Date((selected.disputedAt + 30 * 86400) * 1000).toLocaleString()}. After
                    this time, anyone can settle with a 50/50 gross split.
                  </p>
                )}
                <div className="modal-notice">
                  <Icon name="shield" size={17} />
                  <span>
                    Settlement credits withdrawable balances; it does not transfer funds
                    immediately. Releases and resolutions are irreversible. Confirm every detail in
                    your wallet.
                  </span>
                </div>
              </>
            )}
            {modal === "guide" && (
              <>
                <span className="modal-symbol">
                  <Icon name="shield" size={25} />
                </span>
                <h2>A handshake, backed by code.</h2>
                <p className="modal-description">
                  This app is connected to the supplied Sepolia deployment. You need a browser
                  wallet and Sepolia test ETH for gas.
                </p>
                <div className="guide-steps">
                  {[
                    [
                      "01",
                      "Create & fund",
                      "The buyer locks ETH or an ERC-20 token. ERC-20 funding may require an approval first. Deadlines must be within 365 days.",
                    ],
                    [
                      "02",
                      "Release or resolve",
                      "The buyer releases payment; the seller may refund at any time. The buyer may refund after the deadline. Either party can dispute if an arbiter was chosen.",
                    ],
                    [
                      "03",
                      "Withdraw your balance",
                      "Settlement credits claimable balances. Each recipient withdraws each token separately to a non-zero destination.",
                    ],
                  ].map(([n, title, text]) => (
                    <div key={n}>
                      <span>{n}</span>
                      <section>
                        <h4>{title}</h4>
                        <p>{text}</p>
                      </section>
                    </div>
                  ))}
                </div>
                <div className="guide-note">
                  <b>Important trust boundaries</b>
                  <p>
                    Arbiters choose dispute splits. After 30 days without resolution, anyone can
                    trigger a 50/50 split. Seller fees are snapshotted per deal and capped at 5%.
                    Refunds are fee-free.
                  </p>
                  <p>
                    Without an arbiter, the seller trusts the buyer to release. Fee-on-transfer
                    tokens are rejected. Tokens with restrictions or rebasing behavior may fail. The
                    supplied contract is not independently audited. Use test assets only.
                  </p>
                </div>
                <a
                  className="secondary-button full-width"
                  href={`${EXPLORER}/address/${CONTRACT_ADDRESS}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Inspect deployed contract
                  <Icon name="external" size={15} />
                </a>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
function LiveStat({
  label,
  icon,
  children,
}: {
  label: string;
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">
          <Icon name={icon} size={18} />
        </span>
      </div>
      <div className="live-stat-content">{children}</div>
    </div>
  );
}
function LiveCreate({
  onSubmit,
  disabled,
  fee,
}: {
  onSubmit: (i: CreateInput) => Promise<void>;
  disabled: boolean;
  fee: number;
}) {
  const [erc20, setErc20] = useState(false);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const max = new Date(Date.now() + 364 * 86400000).toISOString().slice(0, 10);
  return (
    <>
      <span className="modal-symbol">
        <Icon name="layers" size={25} />
      </span>
      <h2>Start with an agreement.</h2>
      <p className="modal-description">
        Create and fund an escrow on Sepolia. Your wallet is the buyer. Only contract fields are
        stored on-chain.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void onSubmit({
            seller: String(f.get("seller")).trim(),
            arbiter: String(f.get("arbiter") ?? "").trim(),
            token: erc20 ? String(f.get("tokenAddress")).trim() : ZeroAddress,
            amount: String(f.get("amount")),
            deadline: String(f.get("deadline")),
          });
        }}
      >
        <fieldset disabled={disabled}>
          <label className="form-label">
            Seller address
            <input name="seller" required pattern="0x[a-fA-F0-9]{40}" placeholder="0x…" />
          </label>
          <div className="form-columns">
            <label className="form-label">
              Amount
              <input
                name="amount"
                required
                inputMode="decimal"
                pattern="[0-9]+(\.[0-9]+)?"
                placeholder="0.00"
              />
            </label>
            <label className="form-label">
              Asset
              <select
                value={erc20 ? "ERC20" : "ETH"}
                onChange={(e) => setErc20(e.target.value === "ERC20")}
              >
                <option>ETH</option>
                <option value="ERC20">ERC-20</option>
              </select>
            </label>
          </div>
          {erc20 && (
            <label className="form-label">
              Sepolia ERC-20 contract
              <input name="tokenAddress" required pattern="0x[a-fA-F0-9]{40}" placeholder="0x…" />
              <small>Use a token both parties trust. Verify the token address on Sepolia.</small>
            </label>
          )}
          <label className="form-label">
            Refund deadline
            <input
              type="date"
              name="deadline"
              required
              min={tomorrow}
              max={max}
              defaultValue={tomorrow}
            />
            <small>Deadline is set to 12:00 local time on the selected date.</small>
          </label>
          <label className="form-label">
            Arbiter address <span className="optional">Optional</span>
            <input name="arbiter" pattern="0x[a-fA-F0-9]{40}" placeholder="0x…" />
            <small>
              Choose a third party both sides trust. Without one, disputes are unavailable.
            </small>
          </label>
          <div className="modal-notice">
            <Icon name="help" size={17} />
            <span>
              New escrow seller fee: {(fee / 100).toFixed(2)}%, excluding gas.{" "}
              {erc20
                ? "You may need to confirm token approval and funding separately."
                : "Funding locks the exact ETH amount in the contract."}{" "}
              Use Sepolia test assets only.
            </span>
          </div>
          <button className="primary-button full-width">
            {disabled ? "Waiting for wallet…" : "Create & fund on Sepolia"}
            <Icon name="arrow" size={17} />
          </button>
        </fieldset>
      </form>
    </>
  );
}