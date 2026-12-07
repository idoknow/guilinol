import {S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand} from '@aws-sdk/client-s3'

/** 流式写入的兜底上限：调用方应先按自己的限额读好字节再 put，这里只防有人把无上限的流直接传进来。 */
export const MAX_STREAM_PUT_BYTES = 32 * 1024 * 1024

export async function streamBytes(stream, cap = MAX_STREAM_PUT_BYTES) {
  const reader = stream.getReader(), chunks = []
  let size = 0
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > cap) {
        await reader.cancel()
        throw Object.assign(new Error(`bucket put stream exceeds ${cap} bytes`), {code: 'too_large'})
      }
      chunks.push(value)
    }
  } finally {reader.releaseLock()}
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength}
  return bytes
}

export function bucket(endpoint, Bucket = 'glol-feedback') {
  const client = new S3Client({endpoint, region:'us-east-1', forcePathStyle:true})
  return {
    async get(Key) {
      try {const object = await client.send(new GetObjectCommand({Bucket, Key})); return {body: object.Body.transformToWebStream()}}
      catch (error) {if (error.$metadata?.httpStatusCode === 404) return null; throw error}
    },
    async put(Key, data) {
      const Body = data instanceof ReadableStream ? await streamBytes(data) : data instanceof Uint8Array ? data : new Uint8Array(data)
      await client.send(new PutObjectCommand({Bucket, Key, Body}))
    },
    async delete(keys) {for (const Key of [].concat(keys)) await client.send(new DeleteObjectCommand({Bucket, Key}))}
  }
}
