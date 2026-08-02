/**
 * Supabase 匿名用户系统
 * 
 * 基于 Supabase Anonymous Sign-Ins：
 * - signInAnonymously() 创建真实用户记录
 * - JWT 包含 is_anonymous 声明
 * - 用户可后续升级为完整账号
 * - 跨设备数据同步
 * 
 * 使用前需设置环境变量：
 * VITE_SUPABASE_URL=https://your-project.supabase.co
 * VITE_SUPABASE_ANON_KEY=your-anon-key
 */

import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

let supabase: SupabaseClient | null = null;
let currentUser: User | null = null;

// 尝试初始化 Supabase（仅在配置了环境变量时）
const getSupabase = (): SupabaseClient | null => {
  if (supabase) return supabase;
  
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  
  if (!url || !key) {
    console.log('📡 Supabase 未配置，使用本地存储');
    return null;
  }
  
  supabase = createClient(url, key, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  
  return supabase;
};

/**
 * 匿名登录
 * 返回用户 ID，用于跨设备同步
 */
export const signInAnonymously = async (): Promise<string> => {
  const client = getSupabase();
  if (!client) {
    // 降级：使用 localStorage 中的 UUID
    return getLocalUserId();
  }
  
  try {
    const { data, error } = await client.auth.signInAnonymously();
    if (error) throw error;
    
    currentUser = data.user;
    console.log('🔐 Supabase 匿名登录成功:', data.user?.id);
    return data.user?.id || getLocalUserId();
  } catch (e) {
    console.warn('Supabase 匿名登录失败，使用本地存储:', e);
    return getLocalUserId();
  }
};

/**
 * 获取当前用户 ID
 */
export const getUserId = async (): Promise<string> => {
  const client = getSupabase();
  if (!client) return getLocalUserId();
  
  try {
    const { data: { session } } = await client.auth.getSession();
    if (session?.user) {
      currentUser = session.user;
      return session.user.id;
    }
    
    // 尝试匿名登录
    return await signInAnonymously();
  } catch {
    return getLocalUserId();
  }
};

/**
 * 同步用户数据到 Supabase
 */
export const syncUserData = async (table: string, data: Record<string, unknown>): Promise<boolean> => {
  const client = getSupabase();
  if (!client) return false;
  
  try {
    const { error } = await client.from(table).upsert(data);
    if (error) throw error;
    return true;
  } catch (e) {
    console.warn('Supabase 数据同步失败:', e);
    return false;
  }
};

/**
 * 从 Supabase 拉取用户数据
 */
export const fetchUserData = async (table: string, userId: string): Promise<any[] | null> => {
  const client = getSupabase();
  if (!client) return null;
  
  try {
    const { data, error } = await client
      .from(table)
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    return data;
  } catch (e) {
    console.warn('Supabase 数据拉取失败:', e);
    return null;
  }
};

/**
 * 本地 UUID（降级方案）
 */
const getLocalUserId = (): string => {
  const key = 'starfield-user-id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
};

/**
 * 检查 Supabase 是否可用
 */
export const isSupabaseAvailable = (): boolean => {
  return !!import.meta.env.VITE_SUPABASE_URL && !!import.meta.env.VITE_SUPABASE_ANON_KEY;
};