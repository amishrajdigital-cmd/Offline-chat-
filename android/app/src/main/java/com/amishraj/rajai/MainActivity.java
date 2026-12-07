package com.amishraj.rajai;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register the local (non-npm) native inference bridge before the
        // Capacitor bridge is created so JS can resolve it as RajAINative.
        registerPlugin(RajAINativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
