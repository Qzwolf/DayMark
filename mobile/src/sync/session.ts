import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { createVault, openVault, recoverVault, type Vault } from '../crypto/index.ts';
import type { Dao } from '../db/dao.ts';
import { authenticate, client, HttpError, type Tokens } from './api.ts';
import { synchronize, IntegrityError, type MediaIO } from './engine.ts';

type Binding = { email: string; salt: string; endpoint: string; fingerprint: string; enabled: boolean };
type Session = { tokens: Tokens; key: string; passwordKey?: string };
type Pending = {
  email: string;
  loginHash: string;
  tokens: Tokens;
  vault: Vault | null;
  prepared?: Pick<Awaited<ReturnType<typeof createVault>>, 'vault' | 'key' | 'passwordKey'>;
};
type State = {
  account: string | null;
  enabled: boolean;
  status: 'idle' | 'syncing' | 'synced' | 'pending';
  error: string | null;
};
export interface Secrets {
  get(slot: string): Promise<string | null>;
  set(slot: string, value: string): Promise<void>;
  clear(slot: string): Promise<void>;
}
const digest = (value: string) => bytesToHex(sha256(new TextEncoder().encode(value)));
const slot = (b: Binding) =>
  'daymark.v1.' + digest(JSON.stringify([b.endpoint, b.email, b.salt, b.fingerprint]));
const expired = '登录已过期，请重新登录。';
const offline = '无法连接同步服务，本地修改已保留。请检查网络和服务器地址。';
const wrongAccount = '此资料库已绑定其他账号、密钥或服务器。为保护本地数据，已停止同步。';
class Message extends Error {}
function explain(e: unknown): string {
  if (e instanceof Message) return e.message;
  if (e instanceof IntegrityError) return '密文或附件校验失败，已停止同步，请保留本地数据。';
  if (e instanceof HttpError) {
    if (e.status === 401 || e.status === 403) return expired;
    if (e.status === 413) return '加密后文件超过上传大小限制，请减小图片。';
    if (e.status === 400) return '服务器拒绝了请求，请检查输入或单条记录大小。';
    if (e.status === 404) return '同步接口或附件不存在，请检查服务器版本和对象存储。';
  }
  return offline;
}

export function createManager(
  dao: Dao,
  endpoint: string,
  secrets: Secrets,
  files: MediaIO,
  changed: (s: State) => void,
  conflicted: (count: number) => void,
) {
  const saved = dao.sync.pref('cloud_binding');
  let binding: Binding | undefined = saved ? JSON.parse(saved) : undefined;
  let pending: Pending | undefined;
  let generation = 0;
  let running: Promise<void> | undefined;
  let queued = false;
  let changing = false;
  const state = (status: State['status'], error: string | null = null): State => ({
    account: binding?.email ?? null,
    enabled: !!binding?.enabled,
    status,
    error,
  });

  async function run(b: Binding) {
    if (b.endpoint !== endpoint) throw new Message(wrongAccount);
    const raw = await secrets.get(slot(b));
    if (!raw) throw new Message('设备密钥不可用，请重新登录并解锁。');
    const session: Session = JSON.parse(raw);
    if (session.tokens.kdfSalt !== b.salt || digest(session.key) !== b.fingerprint)
      throw new Message(wrongAccount);
    const api = client(endpoint, session.tokens, async (tokens) => {
      session.tokens = tokens;
      await secrets.set(slot(b), JSON.stringify(session));
    });
    let count = 0;
    do {
      queued = false;
      count += (await synchronize(dao, api, session.key, files)).conflicts;
    } while (queued || dao.sync.pending());
    if (count) conflicted(count);
  }

  function retry(): Promise<void> {
    if (running) {
      queued = true;
      return running;
    }
    if (!binding?.enabled || changing) return Promise.resolve();
    changed(state('syncing'));
    running = run(binding)
      .then(
        () => changed(state('synced')),
        (e) => changed(state('pending', explain(e))),
      )
      .finally(() => {
        running = undefined;
      });
    return running;
  }

  function cancel() {
    generation++;
    pending = undefined;
  }
  function current() {
    if (!pending) throw new Message('会话已取消，请重新登录。');
    return pending;
  }
  async function login(email: string, password: string, register: boolean) {
    cancel();
    const id = generation;
    email = email.trim().toLowerCase();
    if (!endpoint) throw new Message('请配置 EXPO_PUBLIC_API_URL，正式环境需要 HTTPS。');
    if (binding && (binding.email !== email || binding.endpoint !== endpoint))
      throw new Message(wrongAccount);
    try {
      const tokens = await authenticate(endpoint, email, password, register);
      if (binding && binding.salt !== tokens.kdfSalt) throw new Message(wrongAccount);
      const api = client(endpoint, tokens, async (next) => {
        Object.assign(tokens, next);
      });
      const vault = await api.vault();
      if (!vault && (binding || (await api.pull('0', 1)).changes.length))
        throw new Message('云端已有记录但缺少密钥封装，无法安全初始化。');
      if (generation !== id) throw new Message('已取消登录。');
      pending = { email, tokens, vault, loginHash: digest(password) };
      return !!vault;
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 409) throw new Message('邮箱已注册，请登录。');
        if (e.status === 401) throw new Message('邮箱或登录密码不正确。');
        if (e.status === 400)
          throw new Message('请检查邮箱，登录密码至少 8 字符、最多 72 个 UTF-8 字节。');
      }
      throw new Message(explain(e));
    }
  }

  async function prepare(password: string) {
    const p = current();
    if (p.vault || binding) throw new Message('该账号已有密钥，请重新登录。');
    if (password.trim().length < 12 || digest(password) === p.loginHash)
      throw new Message('同步主密码需至少 12 个字符，且不能与登录密码相同。');
    const { recoveryKey, ...prepared } = await createVault(password, p.tokens.kdfSalt).catch(() => {
      throw new Message('无法生成安全密钥，请检查设备环境。');
    });
    if (p !== current()) throw new Message('登录会话已更改。');
    p.prepared = prepared;
    return recoveryKey;
  }

  async function activate(p: Pending, key: string, passwordKey?: string) {
    const b = {
      email: p.email,
      salt: p.tokens.kdfSalt,
      endpoint,
      enabled: true,
      fingerprint: digest(key),
    };
    if (binding && slot(binding) !== slot(b)) throw new Message(wrongAccount);
    if (changing) throw new Message('正在切换会话，请稍后重试。');
    changing = true;
    try {
      await running;
      if (current() !== p) throw new Message('会话已更改，请重新登录。');
      const session: Session = { tokens: p.tokens, key, passwordKey };
      await secrets.set(slot(b), JSON.stringify(session));
      dao.sync.put('cloud_binding', JSON.stringify(b));
      binding = b;
      cancel();
    } catch (e) {
      throw new Message(
        e instanceof Message ? e.message : '无法安全保存会话，请检查设备安全存储并重新登录。',
      );
    } finally {
      changing = false;
    }
    void retry();
  }
  async function confirm() {
    const p = current();
    const ready = p.prepared;
    if (!ready || p.vault) throw new Message('请先生成并保存恢复密钥。');
    const api = client(endpoint, p.tokens, async (next) => {
      p.tokens = next;
    });
    try {
      await api.createVault(ready.vault);
    } catch (e) {
      // The first POST may have succeeded even if this device missed the response.
      if (!(e instanceof HttpError && e.status === 409)) throw new Message(explain(e));
      const v = await api.vault().catch(() => null);
      if (
        !v ||
        v.passwordWrap !== ready.vault.passwordWrap ||
        v.recoveryWrap !== ready.vault.recoveryWrap
      )
        throw new Message('其他设备已设置密钥。请取消并重新登录，使用已有密钥。');
    }
    await activate(p, ready.key, ready.passwordKey);
  }

  async function unlock(secret: string, recovery: boolean) {
    const p = current();
    if (!p.vault) throw new Message('尚未设置密钥。');
    let unlocked: { key: string; passwordKey?: string };
    try {
      unlocked = recovery
        ? { key: await recoverVault(p.vault, secret) }
        : await openVault(p.vault, secret, p.tokens.kdfSalt);
    } catch {
      throw new Message('无法解锁，请检查同步主密码或恢复密钥。');
    }
    await activate(p, unlocked.key, unlocked.passwordKey);
  }
  async function pause() {
    if (changing || !binding) return;
    changing = true;
    cancel();
    try {
      await running;
      const paused = { ...binding, enabled: false };
      dao.sync.put('cloud_binding', JSON.stringify(paused));
      binding = paused;
      changed(state('idle'));
      await secrets.clear(slot(paused));
    } catch {
      throw new Message('无法完成暂停或清理设备密钥，请检查设备安全存储。');
    } finally {
      changing = false;
    }
  }

  return {
    endpoint,
    initial: state(binding?.enabled ? 'pending' : 'idle'),
    login,
    prepare,
    confirm,
    unlock,
    pause,
    retry,
    cancel,
  };
}
