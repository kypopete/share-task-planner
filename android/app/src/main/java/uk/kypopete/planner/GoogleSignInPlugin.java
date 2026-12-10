package uk.kypopete.planner;

import android.os.CancellationSignal;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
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
 * Shows Android's Google account picker and returns a Google ID token, which the web layer
 * exchanges for a Firebase session (Google blocks its web sign-in pop-up inside app WebViews).
 */
@CapacitorPlugin(name = "GoogleSignIn")
public class GoogleSignInPlugin extends Plugin {

    @PluginMethod
    public void signIn(PluginCall call) {
        String webClientId = call.getString("webClientId");
        if (webClientId == null || webClientId.startsWith("REPLACE")) {
            call.reject("Google sign-in isn't configured in this build yet");
            return;
        }
        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(webClientId).build();
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
        CredentialManager cm = CredentialManager.create(getContext());
        cm.getCredentialAsync(getActivity(), request, new CancellationSignal(), ContextCompat.getMainExecutor(getContext()),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential c = response.getCredential();
                    if (c instanceof CustomCredential && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                        try {
                            GoogleIdTokenCredential g = GoogleIdTokenCredential.createFrom(c.getData());
                            JSObject r = new JSObject();
                            r.put("idToken", g.getIdToken());
                            call.resolve(r);
                        } catch (Exception e) {
                            call.reject("Couldn't read the Google credential: " + e.getMessage());
                        }
                    } else {
                        call.reject("Unexpected credential type");
                    }
                }

                @Override
                public void onError(@NonNull GetCredentialException e) {
                    String detail = e.getClass().getSimpleName() + ": " + e.getType() + " / " + e.getMessage();
                    android.util.Log.w("PlannerGoogle", detail);
                    if (e instanceof GetCredentialCancellationException) call.reject(detail, "CANCELLED");
                    else if (e instanceof NoCredentialException) call.reject(detail, "NO_GOOGLE_ACCOUNT");
                    else call.reject(detail, "GOOGLE_ERROR");
                }
            });
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        CredentialManager.create(getContext()).clearCredentialStateAsync(new ClearCredentialStateRequest(), new CancellationSignal(),
            ContextCompat.getMainExecutor(getContext()), new CredentialManagerCallback<Void, ClearCredentialException>() {
                @Override public void onResult(Void v) { call.resolve(); }
                @Override public void onError(@NonNull ClearCredentialException e) { call.resolve(); }
            });
    }
}
