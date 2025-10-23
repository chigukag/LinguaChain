 
import { describe, it, expect, beforeEach } from "vitest";
import { ClarityValue, booleanCV, bufferCV, stringAsciiCV, uintCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_DUPLICATE_CONTENT = 101;
const ERR_INVALID_LANGUAGE_ID = 102;
const ERR_INVALID_DESCRIPTION = 103;
const ERR_INVALID_HASH = 104;
const ERR_CONTRIBUTION_NOT_FOUND = 105;
const ERR_ALREADY_VERIFIED = 106;
const ERR_AUTHORITY_NOT_VERIFIED = 108;
const ERR_INVALID_METADATA = 109;
const ERR_MAX_CONTRIBUTIONS = 110;

interface Contribution {
  contentHash: Buffer;
  languageId: string;
  description: string;
  contributor: string;
  timestamp: number;
  verified: boolean;
  metadata: string;
  verificationCount: number;
}

interface Vote {
  vote: boolean;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class ContributionRegistryMock {
  state: {
    contributionCounter: number;
    maxContributions: number;
    authorityContract: string | null;
    verificationThreshold: number;
    submissionFee: number;
    contributions: Map<number, Contribution>;
    contentHashes: Map<string, { contributionId: number }>;
    verificationVotes: Map<string, Vote>;
  } = {
    contributionCounter: 0,
    maxContributions: 10000,
    authorityContract: null,
    verificationThreshold: 3,
    submissionFee: 500,
    contributions: new Map(),
    contentHashes: new Map(),
    verificationVotes: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1TEST";
  authorities: Set<string> = new Set(["ST1TEST"]);
  stxTransfers: Array<{ amount: number; from: string; to: string | null }> = [];

  reset() {
    this.state = {
      contributionCounter: 0,
      maxContributions: 10000,
      authorityContract: null,
      verificationThreshold: 3,
      submissionFee: 500,
      contributions: new Map(),
      contentHashes: new Map(),
      verificationVotes: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1TEST";
    this.authorities = new Set(["ST1TEST"]);
    this.stxTransfers = [];
  }

  setAuthorityContract(principal: string): Result<boolean> {
    if (principal === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    if (this.state.authorityContract !== null) return { ok: false, value: false };
    this.state.authorityContract = principal;
    return { ok: true, value: true };
  }

  setSubmissionFee(fee: number): Result<boolean> {
    if (!this.state.authorityContract) return { ok: false, value: false };
    this.state.submissionFee = fee;
    return { ok: true, value: true };
  }

  submitContribution(hash: Buffer, languageId: string, description: string, metadata: string): Result<number> {
    if (this.state.contributionCounter >= this.state.maxContributions) return { ok: false, value: ERR_MAX_CONTRIBUTIONS };
    if (hash.length !== 32) return { ok: false, value: ERR_INVALID_HASH };
    if (!languageId || languageId.length > 32) return { ok: false, value: ERR_INVALID_LANGUAGE_ID };
    if (!description || description.length > 256) return { ok: false, value: ERR_INVALID_DESCRIPTION };
    if (metadata.length > 512) return { ok: false, value: ERR_INVALID_METADATA };
    if (this.state.contentHashes.has(hash.toString("hex"))) return { ok: false, value: ERR_DUPLICATE_CONTENT };
    if (!this.state.authorityContract) return { ok: false, value: ERR_AUTHORITY_NOT_VERIFIED };
    this.stxTransfers.push({ amount: this.state.submissionFee, from: this.caller, to: this.state.authorityContract });
    const id = this.state.contributionCounter;
    this.state.contributions.set(id, {
      contentHash: hash,
      languageId,
      description,
      contributor: this.caller,
      timestamp: this.blockHeight,
      verified: false,
      metadata,
      verificationCount: 0,
    });
    this.state.contentHashes.set(hash.toString("hex"), { contributionId: id });
    this.state.contributionCounter++;
    return { ok: true, value: id };
  }

  voteOnContribution(id: number, vote: boolean): Result<boolean> {
    const contribution = this.state.contributions.get(id);
    if (!contribution) return { ok: false, value: ERR_CONTRIBUTION_NOT_FOUND };
    if (contribution.verified) return { ok: false, value: ERR_ALREADY_VERIFIED };
    const voteKey = `${id}-${this.caller}`;
    if (this.state.verificationVotes.has(voteKey)) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.verificationVotes.set(voteKey, { vote });
    const newCount = vote ? contribution.verificationCount + 1 : contribution.verificationCount;
    this.state.contributions.set(id, {
      ...contribution,
      verificationCount: newCount,
      verified: newCount >= this.state.verificationThreshold,
    });
    return { ok: true, value: true };
  }

  getContribution(id: number): Contribution | null {
    return this.state.contributions.get(id) || null;
  }

  getContributionByHash(hash: Buffer): Contribution | null {
    const entry = this.state.contentHashes.get(hash.toString("hex"));
    return entry ? this.state.contributions.get(entry.contributionId) || null : null;
  }

  getContributionCount(): Result<number> {
    return { ok: true, value: this.state.contributionCounter };
  }
}

describe("ContributionRegistry", () => {
  let contract: ContributionRegistryMock;
  const validHash = Buffer.from("a".repeat(64), "hex");

  beforeEach(() => {
    contract = new ContributionRegistryMock();
    contract.reset();
  });

  it("submits contribution successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.submitContribution(validHash, "yiddish", "Greeting phrase", "audio");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const contribution = contract.getContribution(0);
    expect(contribution?.contentHash).toEqual(validHash);
    expect(contribution?.languageId).toBe("yiddish");
    expect(contribution?.description).toBe("Greeting phrase");
    expect(contribution?.metadata).toBe("audio");
    expect(contribution?.contributor).toBe("ST1TEST");
    expect(contribution?.verified).toBe(false);
    expect(contract.stxTransfers).toEqual([{ amount: 500, from: "ST1TEST", to: "ST2TEST" }]);
  });

  it("rejects duplicate content hash", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.submitContribution(validHash, "yiddish", "Greeting phrase", "audio");
    const result = contract.submitContribution(validHash, "yiddish", "Another phrase", "text");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_DUPLICATE_CONTENT);
  });

  it("rejects invalid hash length", () => {
    contract.setAuthorityContract("ST2TEST");
    const invalidHash = Buffer.from("a".repeat(60), "hex");
    const result = contract.submitContribution(invalidHash, "yiddish", "Greeting phrase", "audio");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_HASH);
  });

  it("rejects invalid language ID", () => {
    contract.setAuthorityContract("ST2TEST");
    const longId = "a".repeat(33);
    const result = contract.submitContribution(validHash, longId, "Greeting phrase", "audio");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_LANGUAGE_ID);
  });

  it("rejects invalid description", () => {
    contract.setAuthorityContract("ST2TEST");
    const longDesc = "a".repeat(257);
    const result = contract.submitContribution(validHash, "yiddish", longDesc, "audio");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_DESCRIPTION);
  });

  it("rejects invalid metadata", () => {
    contract.setAuthorityContract("ST2TEST");
    const longMeta = "a".repeat(513);
    const result = contract.submitContribution(validHash, "yiddish", "Greeting phrase", longMeta);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_METADATA);
  });

  it("rejects submission without authority", () => {
    const result = contract.submitContribution(validHash, "yiddish", "Greeting phrase", "audio");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_AUTHORITY_NOT_VERIFIED);
  });

  it("votes on contribution successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.submitContribution(validHash, "yiddish", "Greeting phrase", "audio");
    const result = contract.voteOnContribution(0, true);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const contribution = contract.getContribution(0);
    expect(contribution?.verificationCount).toBe(1);
    expect(contribution?.verified).toBe(false);
  });

  it("verifies contribution after threshold votes", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.submitContribution(validHash, "yiddish", "Greeting phrase", "audio");
    contract.voteOnContribution(0, true);
    contract.caller = "ST2TEST";
    contract.voteOnContribution(0, true);
    contract.caller = "ST3TEST";
    contract.voteOnContribution(0, true);
    const contribution = contract.getContribution(0);
    expect(contribution?.verificationCount).toBe(3);
    expect(contribution?.verified).toBe(true);
  });

  it("rejects vote on verified contribution", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.submitContribution(validHash, "yiddish", "Greeting phrase", "audio");
    contract.voteOnContribution(0, true);
    contract.caller = "ST2TEST";
    contract.voteOnContribution(0, true);
    contract.caller = "ST3TEST";
    contract.voteOnContribution(0, true);
    contract.caller = "ST4TEST";
    const result = contract.voteOnContribution(0, true);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_VERIFIED);
  });

  it("rejects duplicate vote", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.submitContribution(validHash, "yiddish", "Greeting phrase", "audio");
    contract.voteOnContribution(0, true);
    const result = contract.voteOnContribution(0, true);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects vote on non-existent contribution", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.voteOnContribution(99, true);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_CONTRIBUTION_NOT_FOUND);
  });

  it("sets submission fee successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.setSubmissionFee(1000);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.submissionFee).toBe(1000);
  });
});