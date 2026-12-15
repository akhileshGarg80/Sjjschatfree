export type MessageStatus = 'sending' | 'sent' | 'delivered';

export type MessageKind = 'text' | 'image' | 'system' | 'list';

export type ImageSource = 'camera' | 'gallery';

export interface ChecklistItem {
  id: string;
  text: string;
  checked: boolean;
  updatedAt?: number;
}

export interface ProfileUpdatePayload {
  eventId: string;
  oldUsername: string;
  newUsername: string;
  oldPeerId: string;
  newPeerId: string;
  oldDisplayName: string;
  newDisplayName: string;
  ts: number;
}

export interface ChatMessage {
  id: string;
  sender: 'me' | 'peer';
  kind?: MessageKind;
  rawText: string;
  text: string;
  translatedLang?: string;
  detectedLang?: string;
  translating?: boolean;
  translationFailed?: boolean;
  imageUrl?: string;
  imageThumb?: string;
  imageName?: string;
  imageMime?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageBytes?: number;
  imageSource?: ImageSource;
  listTitle?: string;
  listItems?: ChecklistItem[];
  systemEventId?: string;
  transferring?: boolean;
  transferFailed?: boolean;
  savedToDevice?: boolean;
  allowDownload?: boolean;
  viewDurationSec?: number;
  protectScreenshot?: boolean;
  viewedAt?: number;
  expiresAt?: number;
  ts: number;
  status?: MessageStatus;
}

export interface ChatThread {
  peerId: string;
  peerName: string;
  peerUsername?: string;
  peerLang?: string;
  messages: ChatMessage[];
  updatedAt: number;
  unread: number;
}

export interface UserProfile {
  username: string;
  displayName: string;
  peerId: string;
  online: boolean;
  lastSeen: number;
  createdAt: number;
  lang?: string;
  source?: 'local' | 'remote';
}

export interface MailboxItem {
  id: string;
  toUsername: string;
  toPeerId: string;
  fromUsername: string;
  fromDisplayName: string;
  fromPeerId: string;
  fromLang?: string;
  kind: 'text' | 'image' | 'profile-update' | 'list' | 'list-toggle';
  text: string;
  fileName?: string;
  mime?: string;
  width?: number;
  height?: number;
  thumb?: string;
  imageData?: ArrayBuffer;
  blob?: Blob;
  bytes?: number;
  source?: ImageSource;
  allowDownload?: boolean;
  viewDurationSec?: number;
  protectScreenshot?: boolean;
  profileUpdate?: ProfileUpdatePayload;
  listTitle?: string;
  listItems?: ChecklistItem[];
  listTargetMsgId?: string;
  listItemId?: string;
  listChecked?: boolean;
  ts: number;
  delivered: boolean;
}

export interface DeliveredInboxItem extends MailboxItem {
  ownerUsername: string;
}

export type PeerConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export type NodeStatus = 'initializing' | 'ready' | 'offline' | 'error';

export type AppTab = 'qr' | 'scan' | 'chats' | 'online';

export type ThemeMode = 'dark' | 'light';

export type BgPresetId = 'obsidian' | 'twilight' | 'ocean' | 'emerald' | 'rose' | 'amber';

export type FontPresetId = 'sans' | 'cursive' | 'handwritten' | 'serif' | 'rounded' | 'mono';

export interface AppearanceSettings {
  theme: ThemeMode;
  bgPreset: BgPresetId;
  fontPreset: FontPresetId;
}

export interface ImagePrivacySettings {
  allowDownload: boolean;
  viewDurationSec: number;
  protectScreenshot: boolean;
}

export interface GossipUserRecord {
  username: string;
  displayName: string;
  peerId: string;
  online: boolean;
  lastSeen: number;
  lang?: string;
}

export type WirePacket =
  | { type: 'hello'; name: string; username?: string; lang?: string }
  | { type: 'directory-sync'; users: GossipUserRecord[] }
  | {
      type: 'profile-update';
      eventId: string;
      oldUsername: string;
      newUsername: string;
      oldPeerId: string;
      newPeerId: string;
      oldDisplayName: string;
      newDisplayName: string;
      ts: number;
    }
  | { type: 'msg'; id: string; text: string; ts: number; name?: string; username?: string; lang?: string }
  | {
      type: 'list';
      id: string;
      title?: string;
      items: ChecklistItem[];
      ts: number;
      name?: string;
      username?: string;
      lang?: string;
    }
  | { type: 'list-toggle'; id: string; itemId: string; checked: boolean; ts: number }
  | {
      type: 'img-start';
      id: string;
      ts: number;
      name?: string;
      username?: string;
      lang?: string;
      fileName: string;
      mime: string;
      width: number;
      height: number;
      totalBytes: number;
      totalChunks: number;
      thumb?: string;
      source?: ImageSource;
      allowDownload?: boolean;
      viewDurationSec?: number;
      protectScreenshot?: boolean;
    }
  | { type: 'img-chunk'; id: string; index: number; data: string }
  | { type: 'img-end'; id: string }
  | { type: 'img-viewed'; id: string; viewedAt: number; expiresAt?: number }
  | { type: 'ack'; id: string }
  | { type: 'delete'; id: string }
  | { type: 'clear' }
  | { type: 'typing'; active: boolean };

export interface ParsedPeerTarget {
  peerId: string;
  peerName?: string;
  peerUsername?: string;
}
