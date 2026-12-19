import { ensureAiProposalSchemas } from '../data/showFile';
import {
  compileAudioMappingProposal,
  compileCueProposal,
  compileLookProposal,
  compileShowProposal,
  compileTakeProposal,
  compileWallCueProposal,
  type AiDeskSnapshot,
  type AiProposalCandidate,
  type AiProposalKind,
} from './aiBridgeProtocol';

export interface CompiledAiProposal {
  summary: string;
  diffLines: string[];
  candidate: AiProposalCandidate;
}

export interface ProposalRequestDeps {
  getDesk: () => AiDeskSnapshot;
  /** Throws when the request is no longer valid (bridge restarted, another show opened, deadline). */
  verifyActive: () => void;
  ensureSchemas?: (tool: AiProposalKind, show: unknown) => Promise<unknown>;
}

/**
 * Load schemas, compile a proposal against the freshest desk and re-verify the request around the only await.
 * `verifyActive` runs after the schema load and again before the result is handed back, so a show switch
 * during the load never reaches the compiler or the proposal store.
 */
export async function compileProposalRequest(
  tool: AiProposalKind,
  args: Record<string, unknown>,
  deps: ProposalRequestDeps,
): Promise<{ compiled: CompiledAiProposal; freshDesk: AiDeskSnapshot }> {
  await (deps.ensureSchemas ?? ensureAiProposalSchemas)(tool, args.show);
  deps.verifyActive();
  const freshDesk = deps.getDesk();
  const summaryArg = typeof args.summary === 'string' ? args.summary : undefined;
  let compiled: CompiledAiProposal;
  switch (tool) {
    case 'propose_show':
      compiled = compileShowProposal(args.show, summaryArg, freshDesk);
      break;
    case 'propose_look':
      compiled = compileLookProposal(args.patch, summaryArg, freshDesk);
      break;
    case 'propose_cue':
      compiled = compileCueProposal(args as Parameters<typeof compileCueProposal>[0], freshDesk);
      break;
    case 'propose_take':
      compiled = compileTakeProposal(args.timeline, summaryArg, freshDesk);
      break;
    case 'propose_wall_cue':
      compiled = compileWallCueProposal(args as Parameters<typeof compileWallCueProposal>[0], freshDesk);
      break;
    case 'propose_audio_mapping':
      compiled = compileAudioMappingProposal(args as Parameters<typeof compileAudioMappingProposal>[0], freshDesk);
      break;
  }
  deps.verifyActive();
  return { compiled, freshDesk };
}
