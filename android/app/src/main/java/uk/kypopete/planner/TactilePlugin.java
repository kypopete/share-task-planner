package uk.kypopete.planner;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.HapticFeedbackConstants;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Touch feel, borrowed from the BloodSugars app: a light system tick for presses and detents, and
 * richer Pixel haptic "primitives" (with plain buzz patterns as a fallback) for the moments that matter.
 */
@CapacitorPlugin(name = "Tactile")
public class TactilePlugin extends Plugin {

    /** Light tick: a press, or a row passing a detent while dragging. Follows the system touch-feedback setting. */
    @PluginMethod
    public void tick(PluginCall call) {
        getActivity().runOnUiThread(() -> getBridge().getWebView().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK));
        call.resolve();
    }

    /** Firm click: something snapped into place (dropped in the bin, a swipe armed). */
    @PluginMethod
    public void click(PluginCall call) {
        play(Build.VERSION.SDK_INT >= 30 ? composition(new int[][] { { C_CLICK, 100, 0 } }) : null,
            VibrationEffect.createOneShot(20, 200));
        call.resolve();
    }

    /** Rising buzz ending in a firm click: ticked off, sent. */
    @PluginMethod
    public void success(PluginCall call) {
        play(Build.VERSION.SDK_INT >= 30 ? composition(new int[][] { { C_QUICK_RISE, 55, 0 }, { C_CLICK, 100, 50 } }) : null,
            VibrationEffect.createWaveform(new long[] { 0, 35, 60, 45 }, new int[] { 0, 110, 0, 255 }, -1));
        call.resolve();
    }

    /** A bigger celebration: a whole list finished. */
    @PluginMethod
    public void celebrate(PluginCall call) {
        play(Build.VERSION.SDK_INT >= 30 ? composition(new int[][] { { C_QUICK_RISE, 60, 0 }, { C_CLICK, 100, 50 }, { C_CLICK, 70, 90 }, { C_CLICK, 100, 90 } }) : null,
            VibrationEffect.createWaveform(new long[] { 0, 35, 60, 45, 80, 30, 80, 45 }, new int[] { 0, 110, 0, 255, 0, 180, 0, 255 }, -1));
        call.resolve();
    }

    /** Two dull thuds: something went wrong. */
    @PluginMethod
    public void error(PluginCall call) {
        play(Build.VERSION.SDK_INT >= 30 ? composition(new int[][] { { C_THUD, 90, 0 }, { C_THUD, 90, 110 } }) : null,
            VibrationEffect.createWaveform(new long[] { 0, 60, 90, 60 }, new int[] { 0, 200, 0, 200 }, -1));
        call.resolve();
    }

    // VibrationEffect.Composition primitive ids (API 30+)
    private static final int C_CLICK = 1, C_QUICK_RISE = 4, C_THUD = 2;

    /** Each step is {primitive, scale %, delay ms}; null if this phone can't play them all. */
    @android.annotation.SuppressLint("NewApi")
    private VibrationEffect composition(int[][] steps) {
        Vibrator v = vibrator();
        if (v == null) return null;
        int[] ids = new int[steps.length];
        for (int i = 0; i < steps.length; i++) ids[i] = steps[i][0];
        if (!v.areAllPrimitivesSupported(ids)) return null;
        VibrationEffect.Composition c = VibrationEffect.startComposition();
        for (int[] s : steps) c.addPrimitive(s[0], s[1] / 100f, s[2]);
        return c.compose();
    }

    private Vibrator vibrator() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager m = ctx.getSystemService(VibratorManager.class);
            return m != null ? m.getDefaultVibrator() : null;
        }
        return (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
    }

    private void play(VibrationEffect rich, VibrationEffect fallback) {
        Vibrator v = vibrator();
        if (v == null || !v.hasVibrator()) return;
        try { v.vibrate(rich != null ? rich : fallback); } catch (Exception ignored) { }
    }
}
