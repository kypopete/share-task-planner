package uk.kypopete.planner;

import android.os.CancellationSignal;
import android.util.Log;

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
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

/**
 * Returns a Google ID token for the web layer to exchange for a Firebase session (Google blocks
 * its web sign-in pop-up inside app WebViews).
 *
 * If Google answers "[16] Account reauth failed", the app isn't recognised: the package name or
 * signing SHA-1 doesn't match the Android OAuth client in Google Cloud.
 */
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
                    if (msg.contains("[16]")) call.reject(msg, "NOT_REGISTERED");
                    else if (e instanceof GetCredentialCancellationException) call.reject(msg, "CANCELLED");
                    else if (e instanceof NoCredentialException) call.reject(msg, "NO_GOOGLE_ACCOUNT");
                    else call.reject(msg, "GOOGLE_ERROR");
                }
            });
    }

    private void resolveToken(PluginCall call, String idToken) {
        JSObject r = new JSObject();
        r.put("idToken", idToken);
        call.resolve(r);
    }

}
