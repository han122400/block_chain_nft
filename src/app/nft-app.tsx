"use client";

import { FormEvent, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  BaseError,
  isAddress,
  type Hex,
  zeroAddress,
} from "viem";
import {
  useAccount,
  useConnect,
  useDisconnect,
  useReadContract,
  useReadContracts,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { sepolia } from "wagmi/chains";
import { contractABI, contractAddress } from "./contract";

type Metadata = {
  name?: string;
  description?: string;
  image?: string;
  external_url?: string;
};

type PinnedMetadata = {
  imageUri: string;
  imageGatewayUrl: string;
  metadataUri: string;
  metadataGatewayUrl: string;
};

const interfaceChecks = [
  { label: "ERC-721", value: "0x80ac58cd" },
  { label: "ERC-721 Metadata", value: "0x5b5e139f" },
  { label: "ERC-721 Enumerable", value: "0x780e9d63" },
] as const;

const emptySubscribe = () => () => undefined;
const clientSnapshot = () => true;
const serverSnapshot = () => false;

function ipfsToGateway(uri?: string) {
  if (!uri) return "";
  return uri.replace("ipfs://", "https://gateway.pinata.cloud/ipfs/");
}

function shortAddress(value?: string) {
  if (!value) return "-";
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function errorMessage(error: unknown) {
  if (error instanceof BaseError) return error.shortMessage;
  if (error instanceof Error) return error.message;
  return "";
}

export function NftApp() {
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connect, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { data: hash, isPending: isWriting, writeContract, error: writeError } = useWriteContract();
  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({
    hash,
  });

  const [mintName, setMintName] = useState("");
  const [mintDescription, setMintDescription] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [mintTo, setMintTo] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pinning, setPinning] = useState(false);
  const [pinned, setPinned] = useState<PinnedMetadata | null>(null);
  const [pinataError, setPinataError] = useState("");

  const [lookupId, setLookupId] = useState("0");
  const [operator, setOperator] = useState("");
  const [approvalTokenId, setApprovalTokenId] = useState("0");
  const [transferTokenId, setTransferTokenId] = useState("0");
  const [transferTo, setTransferTo] = useState("");
  const [useSafeTransfer, setUseSafeTransfer] = useState(true);
  const [metadataByUri, setMetadataByUri] = useState<Record<string, Metadata>>({});
  const mounted = useSyncExternalStore(emptySubscribe, clientSnapshot, serverSnapshot);

  const walletReady = mounted && isConnected;
  const connectedOnSepolia = mounted && chainId === sepolia.id;
  const accountAddress = address || zeroAddress;
  const lookupTokenId = BigInt(Number(lookupId || 0));

  const { data: balance, refetch: refetchBalance } = useReadContract({
    address: contractAddress,
    abi: contractABI,
    functionName: "balanceOf",
    args: [accountAddress],
    query: {
      enabled: walletReady,
    },
  });

  const { data: totalSupply, refetch: refetchTotalSupply } = useReadContract({
    address: contractAddress,
    abi: contractABI,
    functionName: "totalSupply",
  });

  const tokenIndexContracts = useMemo(() => {
    const total = Number(totalSupply || BigInt(0));
    return Array.from({ length: Math.min(total, 48) }, (_, index) => ({
      address: contractAddress,
      abi: contractABI,
      functionName: "tokenByIndex",
      args: [BigInt(index)],
    }));
  }, [totalSupply]);

  const ownerTokenIndexContracts = useMemo(() => {
    const owned = walletReady ? Number(balance || BigInt(0)) : 0;
    return Array.from({ length: Math.min(owned, 48) }, (_, index) => ({
      address: contractAddress,
      abi: contractABI,
      functionName: "tokenOfOwnerByIndex",
      args: [accountAddress, BigInt(index)],
    }));
  }, [accountAddress, balance, walletReady]);

  const { data: tokenIndexResults, refetch: refetchTokenIndexes } = useReadContracts({
    contracts: tokenIndexContracts,
    query: {
      enabled: tokenIndexContracts.length > 0,
    },
  });

  const { data: ownerTokenIndexResults, refetch: refetchOwnerTokenIndexes } = useReadContracts({
    contracts: ownerTokenIndexContracts,
    query: {
      enabled: ownerTokenIndexContracts.length > 0,
    },
  });

  const fallbackOwnerContracts = useMemo(
    () =>
      Array.from({ length: 48 }, (_, index) => ({
        address: contractAddress,
        abi: contractABI,
        functionName: "ownerOf",
        args: [BigInt(index)],
      })),
    [],
  );

  const { data: fallbackOwnerResults, refetch: refetchFallbackOwners } = useReadContracts({
    contracts: fallbackOwnerContracts,
  });

  const tokenIds = useMemo(() => {
    const ids = [...(tokenIndexResults || []), ...(ownerTokenIndexResults || [])]
        .filter((result) => result.status === "success")
        .map((result) => result.result as unknown as bigint);

    (fallbackOwnerResults || []).forEach((result, index) => {
      if (result.status === "success") ids.push(BigInt(index));
    });

    return [...new Map(ids.map((id) => [id.toString(), id])).values()].sort(
      (a, b) => Number(a - b),
    );
  }, [fallbackOwnerResults, ownerTokenIndexResults, tokenIndexResults]);

  const ownerContracts = useMemo(
    () =>
      tokenIds.map((tokenId) => ({
        address: contractAddress,
        abi: contractABI,
        functionName: "ownerOf",
        args: [tokenId],
      })),
    [tokenIds],
  );

  const uriContracts = useMemo(
    () =>
      tokenIds.map((tokenId) => ({
        address: contractAddress,
        abi: contractABI,
        functionName: "tokenURI",
        args: [tokenId],
      })),
    [tokenIds],
  );

  const { data: ownerResults, refetch: refetchOwners } = useReadContracts({
    contracts: ownerContracts,
    query: { enabled: ownerContracts.length > 0 },
  });

  const { data: uriResults, refetch: refetchUris } = useReadContracts({
    contracts: uriContracts,
    query: { enabled: uriContracts.length > 0 },
  });

  const { data: lookupOwner, refetch: refetchLookupOwner } = useReadContract({
    address: contractAddress,
    abi: contractABI,
    functionName: "ownerOf",
    args: [lookupTokenId],
    query: {
      enabled: lookupId !== "",
      retry: false,
    },
  });

  const { data: lookupUri, refetch: refetchLookupUri } = useReadContract({
    address: contractAddress,
    abi: contractABI,
    functionName: "tokenURI",
    args: [lookupTokenId],
    query: {
      enabled: lookupId !== "",
      retry: false,
    },
  });

  const { data: lookupApproved, refetch: refetchLookupApproved } = useReadContract({
    address: contractAddress,
    abi: contractABI,
    functionName: "getApproved",
    args: [lookupTokenId],
    query: {
      enabled: lookupId !== "",
      retry: false,
    },
  });

  const { data: isApprovedForAll, refetch: refetchApprovalForAll } = useReadContract({
    address: contractAddress,
    abi: contractABI,
    functionName: "isApprovedForAll",
    args: [accountAddress, isAddress(operator) ? operator : zeroAddress],
    query: {
      enabled: walletReady && isAddress(operator),
    },
  });

  const interfaceContracts = interfaceChecks.map((item) => ({
    address: contractAddress,
    abi: contractABI,
    functionName: "supportsInterface",
    args: [item.value as Hex],
  }));

  const { data: interfaceResults } = useReadContracts({
    contracts: interfaceContracts,
  });

  useEffect(() => {
    if (!isConfirmed) return;
    refetchBalance();
    refetchTotalSupply();
    refetchTokenIndexes();
    refetchOwnerTokenIndexes();
    refetchFallbackOwners();
    refetchOwners();
    refetchUris();
    refetchLookupOwner();
    refetchLookupUri();
    refetchLookupApproved();
    refetchApprovalForAll();
  }, [
    isConfirmed,
    refetchApprovalForAll,
    refetchBalance,
    refetchFallbackOwners,
    refetchLookupApproved,
    refetchLookupOwner,
    refetchLookupUri,
    refetchOwnerTokenIndexes,
    refetchOwners,
    refetchTokenIndexes,
    refetchTotalSupply,
    refetchUris,
  ]);

  useEffect(() => {
    const uris = (uriResults || [])
      .filter((result) => result.status === "success")
      .map((result) => String(result.result))
      .filter((uri) => uri && !metadataByUri[uri]);

    if (lookupUri && !metadataByUri[lookupUri]) {
      uris.push(lookupUri);
    }

    if (uris.length === 0) return;

    let cancelled = false;

    Promise.all(
      [...new Set(uris)].map(async (uri) => {
        const response = await fetch(ipfsToGateway(uri));
        if (!response.ok) throw new Error(`metadata fetch failed: ${uri}`);
        return [uri, (await response.json()) as Metadata] as const;
      }),
    )
      .then((entries) => {
        if (!cancelled) {
          setMetadataByUri((current) => ({
            ...current,
            ...Object.fromEntries(entries),
          }));
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [lookupUri, metadataByUri, uriResults]);

  async function handlePinAndMint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPinataError("");
    setPinned(null);

    if (!file) {
      setPinataError("이미지 파일을 선택하세요.");
      return;
    }

    const receiver = mintTo.trim() || address;
    if (!receiver || !isAddress(receiver)) {
      setPinataError("민팅 받을 지갑 주소가 올바르지 않습니다.");
      return;
    }

    setPinning(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("name", mintName);
      formData.append("description", mintDescription);
      formData.append("externalUrl", externalUrl);

      const response = await fetch("/api/pinata", {
        method: "POST",
        body: formData,
      });
      const payload = await response.json();

      if (!response.ok) throw new Error(payload.error || "Pinata 업로드에 실패했습니다.");

      setPinned(payload);
      writeContract({
        address: contractAddress,
        abi: contractABI,
        functionName: "safeMint",
        args: [receiver, payload.metadataUri],
      });
    } catch (error) {
      setPinataError(errorMessage(error));
    } finally {
      setPinning(false);
    }
  }

  function approveToken() {
    if (!isAddress(operator)) return;
    writeContract({
      address: contractAddress,
      abi: contractABI,
      functionName: "approve",
      args: [operator, BigInt(Number(approvalTokenId || 0))],
    });
  }

  function setAllApproval(approved: boolean) {
    if (!isAddress(operator)) return;
    writeContract({
      address: contractAddress,
      abi: contractABI,
      functionName: "setApprovalForAll",
      args: [operator, approved],
    });
  }

  function transferToken() {
    if (!address || !isAddress(transferTo)) return;
    writeContract({
      address: contractAddress,
      abi: contractABI,
      functionName: useSafeTransfer ? "safeTransferFrom" : "transferFrom",
      args: [address, transferTo, BigInt(Number(transferTokenId || 0))],
    });
  }

  const busy = isWriting || isConfirming || pinning;

  return (
    <div className="min-h-screen bg-[#f6f7f3] text-[#151713]">
      <header className="border-b border-black/10 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.24em] text-[#657061]">
              Sepolia ERC-721 Lab
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-normal">MyTestNFT dApp</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#576052]">
              Pinata IPFS에 이미지와 메타데이터를 저장하고, Remix에서 배포한 ERC-721
              컨트랙트의 기본 기능을 테스트합니다.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:items-end">
            <p className="font-mono text-xs text-[#576052]">{shortAddress(contractAddress)}</p>
      {walletReady ? (
              <div className="flex items-center gap-2">
                <span className="rounded border border-black/10 bg-[#edf2e6] px-3 py-2 font-mono text-xs">
                  {shortAddress(address)}
                </span>
                <button className="btn-secondary" onClick={() => disconnect()}>
                  연결 해제
                </button>
              </div>
            ) : (
              <button
                className="btn-primary"
                disabled={!mounted || isConnecting || connectors.length === 0}
                onClick={() => connect({ connector: connectors[0] })}
              >
                지갑 연결
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-5 px-5 py-6 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Metric label="내 NFT" value={walletReady ? String(balance ?? BigInt(0)) : "-"} />
            <Metric label="총 발행량" value={String(totalSupply ?? BigInt(0))} />
            <Metric
              label="네트워크"
              value={!mounted ? "확인 중" : connectedOnSepolia ? "Sepolia" : "확인 필요"}
            />
          </div>

          <Panel title="갤러리">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {tokenIds.length === 0 ? (
                <p className="col-span-full text-sm text-[#657061]">등록된 NFT가 아직 없습니다.</p>
              ) : (
                tokenIds.map((tokenId, index) => {
                  const owner =
                    ownerResults?.[index]?.status === "success"
                      ? String(ownerResults[index].result)
                      : "";
                  const uri =
                    uriResults?.[index]?.status === "success" ? String(uriResults[index].result) : "";
                  const metadata = metadataByUri[uri];
                  const imageUrl = ipfsToGateway(metadata?.image);

                  return (
                    <article
                      key={tokenId.toString()}
                      className="overflow-hidden rounded border border-black/10 bg-white"
                    >
                      <div className="aspect-square bg-[#e5e7dc]">
                        {imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            className="h-full w-full object-cover"
                            src={imageUrl}
                            alt={metadata?.name || `NFT #${tokenId}`}
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center font-mono text-sm text-[#657061]">
                            #{tokenId.toString()}
                          </div>
                        )}
                      </div>
                      <div className="space-y-2 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-base font-semibold">{metadata?.name || "Untitled NFT"}</h3>
                          <button
                            className="btn-compact"
                            onClick={() => setLookupId(tokenId.toString())}
                          >
                            조회
                          </button>
                        </div>
                        <p className="line-clamp-2 min-h-10 text-sm leading-5 text-[#576052]">
                          {metadata?.description || "메타데이터를 불러오는 중입니다."}
                        </p>
                        <p className="font-mono text-xs text-[#657061]">owner {shortAddress(owner)}</p>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </Panel>

          <Panel title="민팅">
            <form className="grid gap-4 md:grid-cols-2" onSubmit={handlePinAndMint}>
              <Field label="NFT 이름">
                <input className="input" value={mintName} onChange={(e) => setMintName(e.target.value)} />
              </Field>
              <Field label="받는 주소">
                <input
                  className="input"
                  placeholder="비우면 연결 지갑"
                  value={mintTo}
                  onChange={(e) => setMintTo(e.target.value)}
                />
              </Field>
              <Field label="설명">
                <textarea
                  className="input min-h-28"
                  value={mintDescription}
                  onChange={(e) => setMintDescription(e.target.value)}
                />
              </Field>
              <div className="space-y-4">
                <Field label="외부 링크">
                  <input
                    className="input"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                  />
                </Field>
                <Field label="이미지 파일">
                  <input
                    className="input file:mr-3 file:rounded file:border-0 file:bg-[#151713] file:px-3 file:py-2 file:text-white"
                    type="file"
                    accept="image/*"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                  />
                </Field>
              </div>
              <div className="md:col-span-2">
                <button className="btn-primary" disabled={!walletReady || busy || !connectedOnSepolia}>
                  {pinning ? "IPFS 업로드 중" : isConfirming ? "트랜잭션 확인 중" : "Pinata 업로드 후 Mint"}
                </button>
              </div>
            </form>
            {pinned && (
              <Status
                tone="success"
                text={`메타데이터 업로드 완료: ${pinned.metadataUri}`}
              />
            )}
            {pinataError && <Status tone="error" text={pinataError} />}
          </Panel>
        </section>

        <aside className="space-y-5">
          <Panel title="토큰 조회">
            <div className="space-y-4">
              <Field label="Token ID">
                <input className="input" value={lookupId} onChange={(e) => setLookupId(e.target.value)} />
              </Field>
              <div className="rounded border border-black/10 bg-[#fbfcf8] p-4 text-sm">
                <InfoRow label="소유자" value={String(lookupOwner || "-")} />
                <InfoRow label="승인 주소" value={String(lookupApproved || "-")} />
                <InfoRow label="tokenURI" value={String(lookupUri || "-")} wrap />
                {lookupUri && metadataByUri[lookupUri]?.image && (
                  <a
                    className="mt-3 inline-flex text-sm font-medium text-[#315f37] underline"
                    href={ipfsToGateway(metadataByUri[lookupUri].image)}
                    target="_blank"
                  >
                    미디어 열기
                  </a>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="승인">
            <div className="space-y-4">
              <Field label="Operator / Approved 주소">
                <input className="input" value={operator} onChange={(e) => setOperator(e.target.value)} />
              </Field>
              <Field label="Token ID">
                <input
                  className="input"
                  value={approvalTokenId}
                  onChange={(e) => setApprovalTokenId(e.target.value)}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" disabled={!isAddress(operator) || busy} onClick={approveToken}>
                  approve
                </button>
                <button
                  className="btn-secondary"
                  disabled={!isAddress(operator) || busy}
                  onClick={() => setAllApproval(true)}
                >
                  setApprovalForAll
                </button>
                <button
                  className="btn-secondary"
                  disabled={!isAddress(operator) || busy}
                  onClick={() => setAllApproval(false)}
                >
                  전체 승인 해제
                </button>
              </div>
              <InfoRow label="전체 승인 상태" value={String(isApprovedForAll ?? "-")} />
            </div>
          </Panel>

          <Panel title="전송">
            <div className="space-y-4">
              <Field label="받는 주소">
                <input className="input" value={transferTo} onChange={(e) => setTransferTo(e.target.value)} />
              </Field>
              <Field label="Token ID">
                <input
                  className="input"
                  value={transferTokenId}
                  onChange={(e) => setTransferTokenId(e.target.value)}
                />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={useSafeTransfer}
                  onChange={(e) => setUseSafeTransfer(e.target.checked)}
                />
                safeTransferFrom 사용
              </label>
              <button className="btn-primary" disabled={!isAddress(transferTo) || busy} onClick={transferToken}>
                전송 실행
              </button>
            </div>
          </Panel>

          <Panel title="ERC-165">
            <div className="space-y-2">
              {interfaceChecks.map((item, index) => (
                <InfoRow
                  key={item.value}
                  label={item.label}
                  value={String(
                    interfaceResults?.[index]?.status === "success"
                      ? interfaceResults[index].result
                      : "-",
                  )}
                />
              ))}
            </div>
          </Panel>

          {(hash || writeError) && (
            <Panel title="트랜잭션">
              {hash && <InfoRow label="hash" value={hash} wrap />}
              {isConfirmed && <Status tone="success" text="트랜잭션이 Sepolia에서 확인되었습니다." />}
              {writeError && <Status tone="error" text={errorMessage(writeError)} />}
            </Panel>
          )}
        </aside>
      </main>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded border border-black/10 bg-white p-5 shadow-sm">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-black/10 bg-white p-4 shadow-sm">
      <p className="text-sm text-[#657061]">{label}</p>
      <p className="mt-2 font-mono text-2xl font-semibold">{value}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-2 text-sm font-medium text-[#31372e]">
      <span>{label}</span>
      {children}
    </label>
  );
}

function InfoRow({ label, value, wrap = false }: { label: string; value: string; wrap?: boolean }) {
  return (
    <div className="grid gap-1 border-b border-black/5 py-2 last:border-b-0 sm:grid-cols-[120px_1fr]">
      <span className="text-xs font-medium uppercase text-[#657061]">{label}</span>
      <span className={`font-mono text-xs ${wrap ? "break-all" : "truncate"}`}>{value}</span>
    </div>
  );
}

function Status({ tone, text }: { tone: "success" | "error"; text: string }) {
  return (
    <p
      className={`mt-4 rounded border px-3 py-2 text-sm ${
        tone === "success"
          ? "border-[#b8d8a8] bg-[#edf7e8] text-[#315f37]"
          : "border-[#e9b9b2] bg-[#fff1ef] text-[#9b2f20]"
      }`}
    >
      {text}
    </p>
  );
}
