import React, { useEffect, useState, useCallback } from 'react';
import { registerPlugin } from '@capacitor/core';

interface PermissionStatus {
  accessibilityGranted: boolean;
  batteryOptimizationsIgnored: boolean;
  microphoneGranted: boolean;
  overlayGranted: boolean;
}

interface MayaAutomationPluginInterface {
  checkPermissionsStatus(): Promise<PermissionStatus>;
  openAccessibilitySettings(): Promise<{ status: string }>;
  requestBatteryWhitelist(): Promise<{ status: string }>;
  openAutoStartSettings(): Promise<{ status: string }>;
  requestMicrophonePermission(): Promise<{ granted: boolean }>;
  openOverlaySettings(): Promise<{ status: string }>;
}

const MayaAutomation = ((globalThis as any).__mayaAutomationPlugin ??=
  registerPlugin<MayaAutomationPluginInterface>('MayaAutomation'));

interface PermissionSetupModalProps {
  isOpen: boolean;
  onComplete: () => void;
}

export const PermissionSetupModal: React.FC<PermissionSetupModalProps> = ({ isOpen, onComplete }) => {
  const [status, setStatus] = useState<PermissionStatus>({
    accessibilityGranted: false,
    batteryOptimizationsIgnored: false,
    microphoneGranted: false,
    overlayGranted: false,
  });
  const [loading, setLoading] = useState(true);

  // Poll permissions from the native bridge
  const refreshPermissions = useCallback(async () => {
    try {
      const res = await MayaAutomation.checkPermissionsStatus();
      setStatus(res);

      // If all critical permissions are granted, auto-complete
      if (res.accessibilityGranted && res.batteryOptimizationsIgnored && res.microphoneGranted) {
        onComplete();
      }
    } catch (err) {
      console.warn('[Maya] Failed to check native permissions:', err);
    } finally {
      setLoading(false);
    }
  }, [onComplete]);

  // Re-check permissions automatically whenever the user returns to the app from Android Settings
  useEffect(() => {
    if (!isOpen) return;

    refreshPermissions();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshPermissions();
      }
    };
    const onFocus = () => {
      refreshPermissions();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
    };
  }, [isOpen, refreshPermissions]);

  if (!isOpen) return null;

  const allCriticalDone =
    status.accessibilityGranted &&
    status.batteryOptimizationsIgnored &&
    status.microphoneGranted;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 select-none">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl text-white">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-zinc-800/80">
          <div>
            <h2 className="text-lg font-semibold tracking-wide text-zinc-100 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-500 animate-pulse" />
              Device Permissions Setup
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Required for hands-free background control across any Android skin.
            </p>
          </div>
        </div>

        {/* Permission List */}
        <div className="space-y-3.5 my-6">
          {/* 1. Accessibility Service */}
          <div className="flex items-center justify-between p-3.5 rounded-xl border border-zinc-800/60 bg-zinc-900/60">
            <div className="pr-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-zinc-200">Accessibility Service</span>
                {status.accessibilityGranted ? (
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-400 font-mono px-1.5 py-0.5 rounded">ACTIVE</span>
                ) : (
                  <span className="text-[10px] bg-amber-500/20 text-amber-400 font-mono px-1.5 py-0.5 rounded">REQUIRED</span>
                )}
              </div>
              <p className="text-xs text-zinc-500 mt-0.5">Controls other apps, taps buttons, auto-plays YouTube.</p>
            </div>
            <button
              onClick={() => MayaAutomation.openAccessibilitySettings()}
              disabled={status.accessibilityGranted}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                status.accessibilityGranted
                  ? 'bg-zinc-800 text-zinc-500 cursor-default'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-lg shadow-cyan-600/20 active:scale-95'
              }`}
            >
              {status.accessibilityGranted ? 'Enabled' : 'Enable'}
            </button>
          </div>

          {/* 2. Battery / Auto-Start Whitelist */}
          <div className="flex items-center justify-between p-3.5 rounded-xl border border-zinc-800/60 bg-zinc-900/60">
            <div className="pr-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-zinc-200">Unrestricted Battery</span>
                {status.batteryOptimizationsIgnored ? (
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-400 font-mono px-1.5 py-0.5 rounded">ACTIVE</span>
                ) : (
                  <span className="text-[10px] bg-amber-500/20 text-amber-400 font-mono px-1.5 py-0.5 rounded">REQUIRED</span>
                )}
              </div>
              <p className="text-xs text-zinc-500 mt-0.5">Stops Xiaomi/OneUI/ColorOS from killing Maya in background.</p>
            </div>
            <div className="flex gap-1.5">
              <button
                onClick={() => MayaAutomation.requestBatteryWhitelist()}
                disabled={status.batteryOptimizationsIgnored}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  status.batteryOptimizationsIgnored
                    ? 'bg-zinc-800 text-zinc-500 cursor-default'
                    : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-lg shadow-cyan-600/20 active:scale-95'
                }`}
              >
                {status.batteryOptimizationsIgnored ? 'Exempted' : 'Whitelist'}
              </button>
              {!status.batteryOptimizationsIgnored && (
                <button
                  onClick={() => MayaAutomation.openAutoStartSettings()}
                  title="Open OEM Auto-Start Settings"
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-all"
                >
                  OEM
                </button>
              )}
            </div>
          </div>

          {/* 3. Microphone (Always-On) */}
          <div className="flex items-center justify-between p-3.5 rounded-xl border border-zinc-800/60 bg-zinc-900/60">
            <div className="pr-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-zinc-200">Continuous Microphone</span>
                {status.microphoneGranted ? (
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-400 font-mono px-1.5 py-0.5 rounded">GRANTED</span>
                ) : (
                  <span className="text-[10px] bg-amber-500/20 text-amber-400 font-mono px-1.5 py-0.5 rounded">REQUIRED</span>
                )}
              </div>
              <p className="text-xs text-zinc-500 mt-0.5">Captures voice commands even when device is locked.</p>
            </div>
            <button
              onClick={() => MayaAutomation.requestMicrophonePermission().then(refreshPermissions)}
              disabled={status.microphoneGranted}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                status.microphoneGranted
                  ? 'bg-zinc-800 text-zinc-500 cursor-default'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-lg shadow-cyan-600/20 active:scale-95'
              }`}
            >
              {status.microphoneGranted ? 'Allowed' : 'Allow'}
            </button>
          </div>

          {/* 4. Display Over Other Apps (Overlay) */}
          <div className="flex items-center justify-between p-3.5 rounded-xl border border-zinc-800/60 bg-zinc-900/60">
            <div className="pr-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-zinc-200">Display Over Apps</span>
                {status.overlayGranted ? (
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-400 font-mono px-1.5 py-0.5 rounded">GRANTED</span>
                ) : (
                  <span className="text-[10px] bg-zinc-700 text-zinc-400 font-mono px-1.5 py-0.5 rounded">OPTIONAL</span>
                )}
              </div>
              <p className="text-xs text-zinc-500 mt-0.5">Allows bringing UI or activities to foreground from locked state.</p>
            </div>
            <button
              onClick={() => MayaAutomation.openOverlaySettings()}
              disabled={status.overlayGranted}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                status.overlayGranted
                  ? 'bg-zinc-800 text-zinc-500 cursor-default'
                  : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
              }`}
            >
              {status.overlayGranted ? 'Allowed' : 'Enable'}
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="pt-4 border-t border-zinc-800/80 flex items-center justify-between">
          <button
            onClick={refreshPermissions}
            disabled={loading}
            className="text-xs font-mono text-zinc-400 hover:text-white underline underline-offset-4"
          >
            {loading ? 'Checking...' : 'Refresh Status'}
          </button>

          <button
            onClick={onComplete}
            disabled={!allCriticalDone}
            className={`px-5 py-2.5 rounded-xl text-xs font-semibold tracking-wide uppercase transition-all ${
              allCriticalDone
                ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-black hover:opacity-95 shadow-lg shadow-emerald-500/20'
                : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
            }`}
          >
            Continue to Maya
          </button>
        </div>
      </div>
    </div>
  );
};

export default PermissionSetupModal;
