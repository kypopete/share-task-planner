package uk.kypopete.planner;

import android.os.CancellationSignal;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.auth.api.signin.GoogleSignInStatusCodes;
import com.google.android.gms.common.api.ApiException;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

/**
 * Returns a Google ID token for the web layer to exchange for a Firebase session (Google blocks
 * its web sign-in pop-up inside app WebViews).
 *
 * Tries Android's Credential Manager first. Some setups get "[16] Account reauth failed" from it
 * even when the Cloud console is configured correctly, so on that error it falls back to the
 * classic Google Sign-In screen, which also reports precise status codes if it fails too.
 */
@SuppressWarnings("deprecation") // classic GoogleSignIn is deprecated but still supported in play-services-auth 21.x
@CapacitorPlugin(name = "GoogleSignIn")
public class GoogleSignInPlugin extends Plugin {
    private static final String TAG = "PlannerGoogle";

    @PluginMethod
    public void signIn(PluginCall call) {
        String webClientId = call.getString("webClientId");
        if (webClientId == null || webClientId.startsWith("REPLACE")) {
            call.reject("Google sign-in isn't configured in this build yet", "NOT_CONFIGURED");
            return;
        }
        GetCredentialRequest request = new GetCredentialRequest.Builder()
            .addCredentialOption(new GetSignInWithGoogleOption.Builder(webClientId).build())
            .build();
        CredentialManager.create(getContext()).getCredentialAsync(getActivity(), request, new CancellationSignal(),
            ContextCompat.getMainExecutor(getContext()),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential c = response.getCredential();
                    if (c instanceof CustomCredential && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                        try {
                            resolveToken(call, GoogleIdTokenCredential.createFrom(c.getData()).getIdToken());
                        } catch (Exception e) {
                            call.reject("Couldn't read the Google credential: " + e.getMessage(), "GOOGLE_ERROR");
                        }
                    } else {
                        call.reject("Unexpected credential type " + c.getType(), "GOOGLE_ERROR");
                    }
                }

                @Override
                public void onError(@NonNull GetCredentialException e) {
                    String msg = String.valueOf(e.getMessage());
                    Log.w(TAG, "Credential Manager: " + e.getType() + " / " + msg);
                    boolean userCancelled = e instanceof GetCredentialCancellationException
                        && !msg.contains("[16]") && !msg.toLowerCase().contains("reauth");
                    if (userCancelled) call.reject(msg, "CANCELLED");
                    else if (e instanceof NoCredentialException) call.reject(msg, "NO_GOOGLE_ACCOUNT");
                    else classicSignIn(call, webClientId, msg);
                }
            });
    }

    private void classicSignIn(PluginCall call, String webClientId, String firstError) {
        Log.w(TAG, "Falling back to classic Google Sign-In after: " + firstError);
        call.getData().put("firstError", firstError);
        startActivityForResult(call, classicClient(webClientId).getSignInIntent(), "onClassicResult");
    }

    @ActivityCallback
    private void onClassicResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String firstError = call.getString("firstError", "");
        try {
            GoogleSignInAccount acct = GoogleSignIn.getSignedInAccountFromIntent(result.getData()).getResult(ApiException.class);
            if (acct == null || acct.getIdToken() == null) {
                call.reject("Google returned no ID token (classic). First error: " + firstError, "GOOGLE_ERROR");
                return;
            }
            resolveToken(call, acct.getIdToken());
        } catch (ApiException e) {
            int code = e.getStatusCode();
            String name = GoogleSignInStatusCodes.getStatusCodeString(code);
            Log.w(TAG, "Classic Google Sign-In failed: " + code + " " + name);
            if (code == GoogleSignInStatusCodes.SIGN_IN_CANCELLED) call.reject("cancelled", "CANCELLED");
            else call.reject("status " + code + " " + name + " (after: " + firstError + ")", "GOOGLE_STATUS_" + code);
        }
    }

    private GoogleSignInClient classicClient(String webClientId) {
        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(webClientId)
            .requestEmail()
            .build();
        return GoogleSignIn.getClient(getActivity(), gso);
    }

    private void resolveToken(PluginCall call, String idToken) {
        JSObject r = new JSObject();
        r.put("idToken", idToken);
        call.resolve(r);
    }

    /**
     * Forget the classic flow's remembered account so the account picker shows next time.
     * Deliberately does NOT clear Credential Manager state: doing that right before a sign-in
     * is a known trigger for "[16] Account reauth failed".
     */
    @PluginMethod
    public void signOut(PluginCall call) {
        String webClientId = call.getString("webClientId");
        if (webClientId == null) { call.resolve(); return; }
        classicClient(webClientId).signOut().addOnCompleteListener(t -> call.resolve());
    }
}
