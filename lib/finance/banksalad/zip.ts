import { inflateRawSync } from "node:zlib";

/*
 * =========================================================
 * 뱅크샐러드 내보내기 zip 해제
 *
 * 뱅크샐러드는 "이름_YYYY-MM-DD~YYYY-MM-DD.zip" 안에
 * xlsx 1개를 넣고 전통 ZIP 암호(ZipCrypto)로 잠가서 보낸다.
 * Node 기본 모듈만으로 해제한다 (zlib + 자체 ZipCrypto).
 * AES 암호화(method 99)는 지원하지 않으며 명확한 오류를 낸다.
 * =========================================================
 */

export class ZipPasswordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipPasswordError";
  }
}

export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipFormatError";
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }

  return table;
})();

function crc32Update(crc: number, byte: number) {
  return (CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0;
}

export function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = crc32Update(crc, byte);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isZipBuffer(buffer: Buffer) {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50;
}

/*
 * xlsx도 내부적으로 zip이다.
 * Office 문서는 [Content_Types].xml을 가지므로 이것으로 구분한다.
 */
export function isOfficeOpenXml(buffer: Buffer) {
  if (!isZipBuffer(buffer)) {
    return false;
  }

  try {
    return listZipEntries(buffer).some(
      (entry) => entry.name === "[Content_Types].xml"
    );
  } catch {
    return false;
  }
}

export type ZipEntry = {
  name: string;
  flags: number;
  method: number;
  modTime: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

function decodeEntryName(bytes: Buffer, flags: number) {
  // bit 11 = UTF-8 파일명. 국내 압축 프로그램은 대부분 CP949로 저장한다.
  if (flags & 0x800) {
    return bytes.toString("utf8");
  }

  try {
    return new TextDecoder("euc-kr").decode(bytes);
  } catch {
    return bytes.toString("latin1");
  }
}

function findEndOfCentralDirectory(buffer: Buffer) {
  const minOffset = Math.max(0, buffer.length - 0xffff - 22);

  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      return offset;
    }
  }

  throw new ZipFormatError("zip 파일 구조를 읽을 수 없습니다.");
}

export function listZipEntries(buffer: Buffer): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralDirectoryOffset = buffer.readUInt32LE(eocd + 16);

  if (centralDirectoryOffset === 0xffffffff) {
    throw new ZipFormatError("ZIP64 형식은 지원하지 않습니다.");
  }

  const entries: ZipEntry[] = [];
  let pointer = centralDirectoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) {
      throw new ZipFormatError("zip 목록이 손상되었습니다.");
    }

    const flags = buffer.readUInt16LE(pointer + 8);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);

    entries.push({
      name: decodeEntryName(
        buffer.subarray(pointer + 46, pointer + 46 + nameLength),
        flags
      ),
      flags,
      method: buffer.readUInt16LE(pointer + 10),
      modTime: buffer.readUInt16LE(pointer + 12),
      crc: buffer.readUInt32LE(pointer + 16),
      compressedSize: buffer.readUInt32LE(pointer + 20),
      uncompressedSize: buffer.readUInt32LE(pointer + 24),
      localHeaderOffset: buffer.readUInt32LE(pointer + 42),
    });

    pointer += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

function createZipCryptoDecryptor(password: string) {
  let key0 = 0x12345678;
  let key1 = 0x23456789;
  let key2 = 0x34567890;

  const updateKeys = (byte: number) => {
    key0 = crc32Update(key0, byte);
    key1 = (key1 + (key0 & 0xff)) >>> 0;
    key1 = (Math.imul(key1, 134775813) + 1) >>> 0;
    key2 = crc32Update(key2, key1 >>> 24);
  };

  // 비밀번호는 UTF-8 바이트로 처리한다 (숫자·영문 비밀번호는 인코딩 무관).
  for (const byte of Buffer.from(password, "utf8")) {
    updateKeys(byte);
  }

  return (data: Buffer) => {
    const output = Buffer.allocUnsafe(data.length);

    for (let index = 0; index < data.length; index += 1) {
      const temp = (key2 | 2) & 0xffff;
      const keyByte = ((temp * (temp ^ 1)) >>> 8) & 0xff;
      const plain = data[index] ^ keyByte;
      output[index] = plain;
      updateKeys(plain);
    }

    return output;
  };
}

export function readZipEntry(
  buffer: Buffer,
  entry: ZipEntry,
  password?: string | null
) {
  const header = entry.localHeaderOffset;

  if (buffer.readUInt32LE(header) !== 0x04034b50) {
    throw new ZipFormatError("zip 항목 헤더가 손상되었습니다.");
  }

  const nameLength = buffer.readUInt16LE(header + 26);
  const extraLength = buffer.readUInt16LE(header + 28);
  const dataStart = header + 30 + nameLength + extraLength;
  let data = buffer.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 99) {
    throw new ZipFormatError(
      "AES 방식으로 암호화된 zip은 아직 지원하지 않습니다."
    );
  }

  const encrypted = (entry.flags & 0x1) === 1;

  if (encrypted) {
    if (!password) {
      throw new ZipPasswordError("zip 파일 비밀번호가 필요합니다.");
    }

    const decrypt = createZipCryptoDecryptor(password);
    const encryptionHeader = decrypt(data.subarray(0, 12));

    // 헤더 마지막 바이트로 비밀번호를 1차 확인한다.
    const expectedCheck =
      entry.flags & 0x8 ? (entry.modTime >>> 8) & 0xff : (entry.crc >>> 24) & 0xff;

    if (encryptionHeader[11] !== expectedCheck) {
      throw new ZipPasswordError("zip 파일 비밀번호가 올바르지 않습니다.");
    }

    data = decrypt(data.subarray(12));
  }

  let content: Buffer;

  try {
    if (entry.method === 0) {
      content = Buffer.from(data);
    } else if (entry.method === 8) {
      content = inflateRawSync(data);
    } else {
      throw new ZipFormatError(
        `지원하지 않는 zip 압축 방식입니다. (method ${entry.method})`
      );
    }
  } catch (error) {
    if (error instanceof ZipFormatError) {
      throw error;
    }
    // 1차 확인을 우연히 통과한 잘못된 비밀번호는 압축 해제 단계에서 실패한다.
    throw encrypted
      ? new ZipPasswordError("zip 파일 비밀번호가 올바르지 않습니다.")
      : new ZipFormatError("zip 압축을 풀 수 없습니다.");
  }

  if (crc32(content) !== entry.crc) {
    throw encrypted
      ? new ZipPasswordError("zip 파일 비밀번호가 올바르지 않습니다.")
      : new ZipFormatError("zip 내용 검증(CRC)에 실패했습니다.");
  }

  return content;
}

/*
 * zip 안의 첫 번째 xlsx 파일을 꺼낸다.
 */
export function extractXlsxFromZip(buffer: Buffer, password?: string | null) {
  const entry = listZipEntries(buffer).find(
    (candidate) =>
      !candidate.name.endsWith("/") &&
      candidate.name.toLowerCase().endsWith(".xlsx")
  );

  if (!entry) {
    throw new ZipFormatError("zip 안에서 xlsx 파일을 찾지 못했습니다.");
  }

  return {
    filename: entry.name.split("/").pop() ?? entry.name,
    content: readZipEntry(buffer, entry, password),
  };
}
