import {env} from 'cloudflare:workers';
import {ApiError} from './planner-server';
export function setting(key:string){const value=(env as unknown as Record<string,unknown>)[key];if(typeof value!=='string'||!value)throw new ApiError(503,'Подключение ещё не настроено. Откройте настройки приложения.');return value;}
export function pushConfig(){return {publicKey:setting('PLANNER_VAPID_PUBLIC_KEY'),privateKey:setting('PLANNER_VAPID_PRIVATE_KEY'),siteURL:setting('PLANNER_SITE_URL')};}
export function telegramConfig(){const e=env as unknown as Record<string,unknown>,botToken=e.PLANNER_TELEGRAM_BOT_TOKEN,chatId=e.PLANNER_TELEGRAM_CHAT_ID;if(typeof botToken!=='string'||!botToken||typeof chatId!=='string'||!chatId)return null;return {botToken,chatId};}

export function selfHosted(){return (env as unknown as Record<string,unknown>).PLANNER_SELF_HOSTED==='true';}
