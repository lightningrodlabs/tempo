import { decode, encode } from '@msgpack/msgpack';

export interface DnaJoiningInfo {
  originalDnaHash: Uint8Array;
  name: string;
  networkSeed: string;
}

export const encodeDnaJoiningInfo = (
  originalDnaHash: Uint8Array,
  name: string,
  networkSeed: string,
): string =>
  btoa(
    String.fromCharCode.apply(
      null,
      Array.from(encode({ originalDnaHash, name, networkSeed })),
    ),
  );

export const decodeDnaJoiningInfo = (shareCode: string): DnaJoiningInfo =>
  decode(
    new Uint8Array(
      atob(shareCode)
        .split('')
        .map((c) => c.charCodeAt(0)),
    ),
  ) as DnaJoiningInfo;
