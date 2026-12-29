import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronUp,
  Clock,
  Crown,
  Loader2,
  Smile,
  Trash2,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';

export interface ActiveChatModesState {
  slowmodeSeconds: number | null;
  subOnly: boolean;
  emoteOnly: boolean;
  followersOnly: boolean;
}

interface ChatQuickActionsMenuProps {
  isAr: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  activeModes: ActiveChatModesState;
  busyCommand: string | null;
  onExecute: (params: {
    command: string;
    label: string;
    modeUpdate?: Partial<ActiveChatModesState>;
    closeAfter?: boolean;
  }) => Promise<void>;
}

const SLOWMODE_PRESETS = [5, 10, 30] as const;

export function ChatQuickActionsMenu({
  isAr,
  open,
  onOpenChange,
  disabled = false,
  activeModes,
  busyCommand,
  onExecute,
}: ChatQuickActionsMenuProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedSlowSec, setSelectedSlowSec] = useState<number>(10);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open, onOpenChange]);

  const activeCount =
    (activeModes.slowmodeSeconds != null ? 1 : 0) +
    (activeModes.subOnly ? 1 : 0) +
    (activeModes.emoteOnly ? 1 : 0) +
    (activeModes.followersOnly ? 1 : 0);

  const isBusy = busyCommand !== null;

  const handleClearChat = () => {
    void onExecute({
      command: '/clear',
      label: isAr ? 'تم تنفيذ مسح الشات (/clear)' : 'Executed Clear Chat (/clear)',
      closeAfter: true,
    });
  };

  const handleToggleSlowmode = () => {
    if (activeModes.slowmodeSeconds != null) {
      void onExecute({
        command: '/slow off',
        label: isAr ? 'تم إيقاف الوضع البطيء (/slow off)' : 'Disabled Slow Mode (/slow off)',
        modeUpdate: { slowmodeSeconds: null },
      });
    } else {
      void onExecute({
        command: `/slow on ${selectedSlowSec}`,
        label: isAr
          ? `تم تفعيل الوضع البطيء (${selectedSlowSec}ث)`
          : `Enabled Slow Mode (${selectedSlowSec}s)`,
        modeUpdate: { slowmodeSeconds: selectedSlowSec },
      });
    }
  };

  const handleSlowPresetClick = (sec: number) => {
    setSelectedSlowSec(sec);
    void onExecute({
      command: `/slow on ${sec}`,
      label: isAr
        ? `تم ضبط الوضع البطيء على ${sec} ثوانٍ (/slow on ${sec})`
        : `Set Slow Mode to ${sec}s (/slow on ${sec})`,
      modeUpdate: { slowmodeSeconds: sec },
    });
  };

  const handleToggleSubOnly = () => {
    const next = !activeModes.subOnly;
    void onExecute({
      command: next ? '/subonly on' : '/subonly off',
      label: next
        ? isAr
          ? 'تم تفعيل وضع المشتركين فقط (/subonly on)'
          : 'Enabled Subscriber-Only Mode (/subonly on)'
        : isAr
          ? 'تم إيقاف وضع المشتركين فقط (/subonly off)'
          : 'Disabled Subscriber-Only Mode (/subonly off)',
      modeUpdate: { subOnly: next },
    });
  };

  const handleToggleEmoteOnly = () => {
    const next = !activeModes.emoteOnly;
    void onExecute({
      command: next ? '/emoteonly on' : '/emoteonly off',
      label: next
        ? isAr
          ? 'تم تفعيل وضع الإيموجي فقط (/emoteonly on)'
          : 'Enabled Emote-Only Mode (/emoteonly on)'
        : isAr
          ? 'تم إيقاف وضع الإيموجي فقط (/emoteonly off)'
          : 'Disabled Emote-Only Mode (/emoteonly off)',
      modeUpdate: { emoteOnly: next },
    });
  };

  const handleToggleFollowersOnly = () => {
    const next = !activeModes.followersOnly;
    void onExecute({
      command: next ? '/followonly on' : '/followonly off',
      label: next
        ? isAr
          ? 'تم تفعيل وضع المتابعين فقط (/followonly on)'
          : 'Enabled Followers-Only Mode (/followonly on)'
        : isAr
          ? 'تم إيقاف وضع المتابعين فقط (/followonly off)'
          : 'Disabled Followers-Only Mode (/followonly off)',
      modeUpdate: { followersOnly: next },
    });
  };

  const slowCmdPreview =
    activeModes.slowmodeSeconds != null ? '/slow off' : `/slow on ${selectedSlowSec}`;
  const subCmdPreview = activeModes.subOnly ? '/subonly off' : '/subonly on';
  const emoteCmdPreview = activeModes.emoteOnly ? '/emoteonly off' : '/emoteonly on';
  const followCmdPreview = activeModes.followersOnly ? '/followonly off' : '/followonly on';

  return (
    <div ref={containerRef} className="relative shrink-0">

      {open && (
        <div
          role="menu"
          aria-label={isAr ? 'قائمة الأوامر السريعة للشات' : 'Chat Quick Actions menu'}
          className="absolute bottom-[calc(100%+10px)] start-0 z-30 w-[min(calc(100vw-2.5rem),390px)] rounded-xl bg-[#181512] border border-[#3E3328] shadow-[0_18px_42px_rgba(0,0,0,0.7)] transition-opacity duration-150"
        >

          <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#1E1A16] border-b border-[#2D261F] rounded-t-xl">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Zap className="w-3.5 h-3.5 text-[#E5BC92] shrink-0" />
                <span className="text-xs font-semibold text-[#FAF6F0]">
                  {isAr ? 'أوامر الشات السريعة' : 'Quick Chat Actions'}
                </span>
              </div>
              <p className="text-[11px] text-[#9E9488] mt-0.5 truncate">
                {isAr
                  ? 'تنفيذ فوري بضغطة واحدة في شات البث'
                  : 'One-click execution directly in stream chat'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={isAr ? 'إغلاق القائمة' : 'Close menu'}
              className="p-1.5 rounded-lg text-[#9A8F83] hover:text-[#FAF6F0] hover:bg-[#2A241E] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#D4A373]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-[#26201B]">

            <button
              type="button"
              role="menuitem"
              disabled={disabled || isBusy}
              onClick={handleClearChat}
              className="w-full min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[#221D18] disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#D4A373]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#EF4444]/12 border border-[#EF4444]/28 text-[#F87171] flex items-center justify-center shrink-0">
                  {busyCommand === '/clear' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#FAF6F0] truncate">
                    {isAr ? 'مسح الشات بالكامل' : 'Clear Chat'}
                  </div>
                  <div className="text-[11px] text-[#9A8F83] truncate">
                    {isAr ? 'حذف سجل الشات الظاهر للمشاهدين فوراً' : 'Wipe visible chat history immediately'}
                  </div>
                </div>
              </div>
              <span className="font-mono text-[11px] text-[#F87171] shrink-0 whitespace-nowrap" dir="ltr">
                /clear
              </span>
            </button>

            <div className="px-4 py-2.5 hover:bg-[#221D18]/70 transition-colors">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  role="menuitem"
                  disabled={disabled || isBusy}
                  onClick={handleToggleSlowmode}
                  className="flex-1 min-h-[40px] flex items-center gap-3 text-start disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#D4A373] rounded-md"
                >
                  <div
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                      activeModes.slowmodeSeconds != null
                        ? 'bg-[#F59E0B]/18 border-[#F59E0B]/45 text-[#FBBF24]'
                        : 'bg-[#F59E0B]/10 border-[#F59E0B]/25 text-[#FBBF24]'
                    }`}
                  >
                    {busyCommand?.startsWith('/slow') ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#FAF6F0] truncate">
                        {isAr ? 'الوضع البطيء (Slowmode)' : 'Slow Mode'}
                      </span>
                      {activeModes.slowmodeSeconds != null && (
                        <span className="text-[11px] font-mono tabular-nums text-[#34D399] whitespace-nowrap">
                          · {isAr ? `مفعّل (${activeModes.slowmodeSeconds}ث)` : `ON (${activeModes.slowmodeSeconds}s)`}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#9A8F83] truncate">
                      {activeModes.slowmodeSeconds != null
                        ? isAr
                          ? 'اضغط لإيقاف الوضع البطيء أو اختر مدة جديدة'
                          : 'Click to disable or pick a different cooldown'
                        : isAr
                          ? 'تحديد فاصل زمني بين رسائل كل مشاهد'
                          : 'Throttle how often viewers can send messages'}
                    </div>
                  </div>
                </button>
                <span className="font-mono text-[11px] text-[#FBBF24] shrink-0 whitespace-nowrap" dir="ltr">
                  {slowCmdPreview}
                </span>
              </div>

              <div className="mt-2 ps-11 flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] text-[#8C8073] me-1">
                  {isAr ? 'المدة:' : 'Interval:'}
                </span>
                {SLOWMODE_PRESETS.map((sec) => {
                  const isActivePreset = activeModes.slowmodeSeconds === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      disabled={disabled || isBusy}
                      onClick={() => handleSlowPresetClick(sec)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                        isActivePreset
                          ? 'bg-[#D4A373]/20 border-[#D4A373]/50 text-[#F2CFA8] font-semibold'
                          : 'bg-[#12100E] border-[#2E2822] text-[#B8AEA2] hover:border-[#4B4035] hover:text-[#FAF6F0]'
                      }`}
                    >
                      {sec}s
                    </button>
                  );
                })}
                {activeModes.slowmodeSeconds != null && (
                  <button
                    type="button"
                    disabled={disabled || isBusy}
                    onClick={handleToggleSlowmode}
                    className="px-2 py-0.5 rounded-md text-[11px] border border-[#EF4444]/35 bg-[#EF4444]/10 text-[#FCA5A5] hover:bg-[#EF4444]/18 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isAr ? 'إيقاف' : 'Off'}
                  </button>
                )}
              </div>
            </div>

            <button
              type="button"
              role="menuitem"
              disabled={disabled || isBusy}
              onClick={handleToggleSubOnly}
              className="w-full min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[#221D18] disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#D4A373]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                    activeModes.subOnly
                      ? 'bg-[#D4A373]/22 border-[#D4A373]/55 text-[#F2CFA8]'
                      : 'bg-[#D4A373]/12 border-[#D4A373]/28 text-[#E5BC92]'
                  }`}
                >
                  {busyCommand?.startsWith('/subonly') ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Crown className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[#FAF6F0] truncate">
                      {isAr ? 'وضع المشتركين فقط' : 'Subscriber-Only Mode'}
                    </span>
                    {activeModes.subOnly && (
                      <span className="text-[11px] font-mono text-[#34D399] whitespace-nowrap">
                        · {isAr ? 'مفعّل' : 'ON'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#9A8F83] truncate">
                    {activeModes.subOnly
                      ? isAr
                        ? 'اضغط لإعادة فتح الشات للجميع'
                        : 'Click to reopen chat to everyone'
                      : isAr
                        ? 'السماح للمشتركين فقط بالكتابة في الشات'
                        : 'Restrict chat messages to subscribers only'}
                  </div>
                </div>
              </div>
              <span className="font-mono text-[11px] text-[#E5BC92] shrink-0 whitespace-nowrap" dir="ltr">
                {subCmdPreview}
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={disabled || isBusy}
              onClick={handleToggleEmoteOnly}
              className="w-full min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[#221D18] disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#D4A373]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                    activeModes.emoteOnly
                      ? 'bg-[#3B82F6]/20 border-[#3B82F6]/45 text-[#93C5FD]'
                      : 'bg-[#221D18] border-[#362E26] text-[#C8BFB5]'
                  }`}
                >
                  {busyCommand?.startsWith('/emoteonly') ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Smile className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[#FAF6F0] truncate">
                      {isAr ? 'وضع الإيموجي فقط' : 'Emote-Only Mode'}
                    </span>
                    {activeModes.emoteOnly && (
                      <span className="text-[11px] font-mono text-[#34D399] whitespace-nowrap">
                        · {isAr ? 'مفعّل' : 'ON'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#9A8F83] truncate">
                    {isAr ? 'السماح بإرسال الإيموجي فقط في الشات' : 'Allow emote-only messages in chat'}
                  </div>
                </div>
              </div>
              <span className="font-mono text-[11px] text-[#B8AEA2] shrink-0 whitespace-nowrap" dir="ltr">
                {emoteCmdPreview}
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={disabled || isBusy}
              onClick={handleToggleFollowersOnly}
              className="w-full min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[#221D18] disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#D4A373]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                    activeModes.followersOnly
                      ? 'bg-[#22C55E]/20 border-[#22C55E]/45 text-[#34D399]'
                      : 'bg-[#22C55E]/10 border-[#22C55E]/25 text-[#34D399]'
                  }`}
                >
                  {busyCommand?.startsWith('/followonly') ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[#FAF6F0] truncate">
                      {isAr ? 'وضع المتابعين فقط' : 'Followers-Only Mode'}
                    </span>
                    {activeModes.followersOnly && (
                      <span className="text-[11px] font-mono text-[#34D399] whitespace-nowrap">
                        · {isAr ? 'مفعّل' : 'ON'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#9A8F83] truncate">
                    {isAr ? 'حصر الكتابة بمتابعي القناة فقط' : 'Restrict chat messages to channel followers'}
                  </div>
                </div>
              </div>
              <span className="font-mono text-[11px] text-[#34D399] shrink-0 whitespace-nowrap" dir="ltr">
                {followCmdPreview}
              </span>
            </button>
          </div>

          <div className="px-4 py-2 bg-[#12100E] border-t border-[#26201B] rounded-b-xl flex items-center justify-between gap-2 text-[11px] text-[#8C8073]">
            <span className="truncate">
              {isAr
                ? 'اختصار سريع: اكتب / داخل حقل الشات لفتح القائمة'
                : 'Tip: Type / in the chat box to open Quick Actions'}
            </span>
            <span className="font-mono text-[10px] text-[#A89C8E] shrink-0">ESC</span>
          </div>
        </div>
      )}

      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[#D4A373] ${
          open
            ? 'bg-[#251F19] border-[#6A5034] text-[#F2CFA8]'
            : 'bg-[#1D1A17] hover:bg-[#27221E] text-[#EAE2D8] border-[#383028] hover:border-[#4D4238]'
        }`}
      >
        {isBusy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E5BC92]" />
        ) : (
          <Zap className="w-3.5 h-3.5 text-[#E5BC92]" />
        )}
        <span>{isAr ? 'أوامر سريعة' : 'Quick Actions'}</span>
        {activeCount > 0 && (
          <span className="font-mono tabular-nums text-[11px] text-[#34D399]" aria-label="Active modes">
            · {activeCount}
          </span>
        )}
        <ChevronUp
          className={`w-3.5 h-3.5 text-[#9A8F83] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#E5BC92]' : ''
          }`}
        />
      </button>
    </div>
  );
}
