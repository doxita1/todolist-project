package com.dayclear.todo;

import android.system.ErrnoException;
import android.system.Os;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

@CapacitorPlugin(name = "DayClearStorage")
public class DayClearStorage extends Plugin {
    @PluginMethod
    public void commit(PluginCall call) {
        File directory = getContext().getFilesDir();
        File pending = new File(directory, "dayclear-data.tmp.json");
        File primary = new File(directory, "dayclear-data.json");
        try {
            Os.rename(pending.getPath(), primary.getPath());
            call.resolve();
        } catch (ErrnoException error) {
            call.reject("Could not commit DayClear data", error);
        }
    }
}
