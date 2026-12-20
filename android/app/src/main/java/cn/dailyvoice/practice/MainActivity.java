package cn.dailyvoice.practice;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.MediaRecorder;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.Locale;
import java.util.UUID;

/**
 * An offline activity. Only packaged assets are allowed into the WebView.
 * The system recorder and document picker remain native. No Internet,
 * filesystem browsing, storage permission, background capture or service.
 */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://practice.localhost/";
    private static final int MIC = 781, EXPORT = 782, IMPORT = 783;
    private static final int MAX_BYTES = 20 * 1024 * 1024;
    private static final long MAX_MS = 180_000;
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private FrameLayout container;
    private SharedPreferences pending;
    private MediaRecorder recorder;
    private ClipPlayer player;
    private String active, requested, speaking, recordingContext;
    private boolean prepared, paused, foreground, destroyed;
    private long since, elapsed;
    // At most one level update may be queued in a slow WebView.
    private String pendingSample;
    private TextToSpeech tts;
    private boolean ttsReady;
    private final Bridge bridge = new Bridge();
    private byte[] exportBytes;
    private volatile String importing;
    private volatile byte[] importBytes;
    private String exportId;

    private final Runnable sample = new Runnable() {
        @Override public void run() {
            if (!prepared || recorder == null || paused) return;
            long ms = elapsed + SystemClock.elapsedRealtime() - since;
            if (ms >= MAX_MS) {
                finishRecording(false);
                return;
            }
            if (web != null && pendingSample == null && foreground && active != null) {
                int peak;
                try { peak = recorder.getMaxAmplitude(); } catch (RuntimeException ignored) { peak = 0; }
                final String id = active;
                pendingSample = id;
                web.evaluateJavascript("window.practiceEvent && window.practiceEvent({kind:'progress',id:"
                    + JSONObject.quote(id) + ",duration:" + ms + ",peak:" + peak + "})", result -> {
                        if (id.equals(pendingSample)) pendingSample = null;
                    });
            }
            main.postDelayed(this, 200);
        }
    };

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        pending = getSharedPreferences("last_take", MODE_PRIVATE);
        // A forced process kill may leave an unfinished, unreferenced take.
        // Only remove private recording files after protecting the recovery slot.
        String protectedId = pending.getString("id", "");
        File[] takes = getFilesDir().listFiles();
        if (takes != null) {
            for (File file : takes) {
                String name = file.getName();
                if (!name.endsWith(".m4a")) continue;
                String id = name.substring(0,name.length()-4);
                if (valid(id) && !id.equals(protectedId)) file.delete();
            }
        }
        container = new FrameLayout(this);
        container.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets s = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(s.left, s.top, s.right, s.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        player = new ClipPlayer(this, main, this::playbackEvent);
        web = new WebView(this);
        // This offline surface has no account fields. Avoid handing a backup
        // passphrase to an autofill provider as a reusable login credential.
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        // Old WebView compositors can display a stale frame indefinitely even
        // as JS and the native recorder keep running. Limit this fallback to
        // factory-era Android 9/10 WebViews. Current engines keep GPU rendering.
        if (Build.VERSION.SDK_INT <= 29) {
            try {
                android.content.pm.PackageInfo engine = WebView.getCurrentWebViewPackage();
                if (engine != null && engine.versionName != null
                    && Integer.parseInt(engine.versionName.split("\\.")[0]) < 80) {
                    web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
                }
            } catch (RuntimeException ignored) { }
        }
        web.setBackgroundColor(Color.rgb(244,247,244));
        container.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(container);
        applyDark(false);
        WebSettings prefs = web.getSettings();
        prefs.setJavaScriptEnabled(true);
        prefs.setDomStorageEnabled(true);
        prefs.setAllowContentAccess(false);
        prefs.setAllowFileAccess(false);
        prefs.setBlockNetworkLoads(true);
        prefs.setJavaScriptCanOpenWindowsAutomatically(false);
        prefs.setSupportMultipleWindows(false);
        prefs.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        prefs.setGeolocationEnabled(false);
        prefs.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if ("GET".equals(request.getMethod()) && (url.equals(ORIGIN+"android.html")
                    || url.equals(ORIGIN+"studio.css") || url.equals(ORIGIN+"studio.js"))) {
                    String name = url.substring(ORIGIN.length());
                    String mime = name.endsWith(".css") ? "text/css" :
                      name.endsWith(".js") ? "application/javascript" : "text/html";
                    try { return new WebResourceResponse(mime, "UTF-8", getAssets().open(name)); }
                    catch (IOException ignored) { }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Unavailable",
                    null, new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(bridge, "PracticeAndroid");
        web.loadUrl(ORIGIN+"android.html");
        try {
            tts = new TextToSpeech(this, result -> main.post(() -> {
                if (destroyed || result != TextToSpeech.SUCCESS || tts == null) return;
                ttsReady = true;
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener(){
                    public void onStart(String id) { }
                    public void onDone(String id) { speechFinished(id, false); }
                    public void onError(String id) { speechFinished(id, true); }
                });
            }));
        } catch (RuntimeException ignored) { ttsReady = false; }
    }

    private void speechFinished(String id, boolean failed) {
        main.post(() -> {
            if (id==null || !id.equals(speaking)) return;
            speaking = null;
            event(failed ? "speechError" : "speechEnd",id,failed ? "系统朗读暂时不可用" : "");
        });
    }
    private void quiet() {
        speaking = null;
        if (tts != null) {try {tts.stop();}catch(RuntimeException ignored){}}
    }
    private void speak(String text, String lang, float rate) {
        quiet();
        player.stop(null);
        if (!foreground || recorder != null || !ttsReady || tts == null || text == null || text.length() > 4000) {
            event("speechError","","离线朗读暂不可用，请检查系统语音设置"); return;
        }
        try {
            Locale wanted = Locale.forLanguageTag(lang);
            Voice best = null;
            if (tts.getVoices() != null) {
                for (Voice voice : tts.getVoices()) {
                    if (voice.isNetworkConnectionRequired() || !wanted.getLanguage().equals(voice.getLocale().getLanguage())) continue;
                    if (voice.getFeatures()!=null && voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                    if (best == null || voice.getLocale().equals(wanted)) best = voice;
                    if (voice.getLocale().equals(wanted)) break;
                }
            }
            if (best == null || tts.setVoice(best) != TextToSpeech.SUCCESS) {
                event("speechError","","请在系统文字转语音设置中安装对应语言的离线语音包"); return;
            }
            tts.setSpeechRate(Math.min(1.3f, Math.max(.7f, rate)));
            speaking = UUID.randomUUID().toString();
            if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, speaking) != TextToSpeech.SUCCESS)
                speechFinished(speaking,true);
        } catch (RuntimeException err) { event("speechError","","无法使用本机朗读服务"); }
    }

    private void applyDark(boolean dark) {
        int color = dark ? 0xff1b302d : Color.WHITE;
        container.setBackgroundColor(color);
        if(Build.VERSION.SDK_INT>=30) {
            int light=android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            android.view.WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.setSystemBarsAppearance(dark ? 0 : light, light);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0 :
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(color);
    }

    private boolean valid(String id) {
        return id != null && id.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}");
    }
    private File takeFile(String id) {
        if(!valid(id)) throw new IllegalArgumentException();
        return new File(getFilesDir(), id+".m4a");
    }
    private void js(String code) {
        if (web!=null && !destroyed) web.evaluateJavascript(code,null);
    }
    private void playbackEvent(String id, String state, int position) {
        js("window.dispatchEvent(new CustomEvent('practice-playback',{detail:{id:"+JSONObject.quote(id)+
            ",state:"+JSONObject.quote(state)+",position:"+position+"}}))");
    }
    private void event(String type,String id,String message) {
        if ("notice".equals(type)) {
            js("window.dispatchEvent(new CustomEvent('practice-notice',{detail:"+JSONObject.quote(message)+"}))");
            return;
        }
        js("window.practiceEvent && window.practiceEvent({kind:"+JSONObject.quote(type)+
            ",id:"+JSONObject.quote(id)+",message:"+JSONObject.quote(message)+"})");
    }

    private void beginRequest(String id, String contextJson) {
        if(contextJson==null || contextJson.length()>32000) {
            event("error",id,"无法保存这份练习的信息，请重试");return;
        }
        if(!valid(id)||!foreground||requested!=null||recorder!=null) {
            event("error",id,"请回到前台，稍后再试"); return;
        }
        if(pending.contains("id")){event("error",id,"尚有录音待恢复，请重新打开应用");return;}
        player.stop(null);
        recordingContext=contextJson;
        quiet();
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED) {
            begin(id); return;
        }
        requested = id;
        try {requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC);}
        catch(RuntimeException error){requested=null;event("error",id,"系统暂时无法申请麦克风权限");}
    }

    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if(code!=MIC || requested==null)return;
        String id=requested;
        if(results.length==0 || results[0]!=PackageManager.PERMISSION_GRANTED) {
            requested=null;
            event("error",id,"未开启麦克风权限。可以在应用设置中允许录音。");
        } else if(foreground) {
            requested=null; begin(id);
        }
    }

    @SuppressWarnings("deprecation")
    private void begin(String id) {
        try {
            active=id;
            recorder=Build.VERSION.SDK_INT>=31 ? new MediaRecorder(this) : new MediaRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioChannels(1);
            recorder.setAudioSamplingRate(44100);
            recorder.setAudioEncodingBitRate(96000);
            recorder.setMaxDuration((int)MAX_MS);
            recorder.setMaxFileSize(MAX_BYTES);
            recorder.setOutputFile(takeFile(id).getAbsolutePath());
            recorder.setOnInfoListener((r,what,extra) -> {
                if (r==recorder && (what==MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED ||
                    what==MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED)) finishRecording(false);
            });
            recorder.setOnErrorListener((r,what,extra) -> {if(r==recorder)finishRecording(false);});
            recorder.prepare(); recorder.start();
            prepared=true;paused=false;since=SystemClock.elapsedRealtime();elapsed=0;
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            main.post(sample);
            event("start",id,"");
        } catch(RuntimeException | IOException ex) {
            finishRecording(true);
            event("error",id,"无法开启录音，请检查麦克风是否被占用，或查看存储空间。");
        }
    }

    private void pauseRecording(String id,boolean value) {
        if(!valid(id)||!id.equals(active)||!prepared||paused==value)return;
        try {
            if(value) {
                recorder.pause();elapsed+=SystemClock.elapsedRealtime()-since;paused=true;
                main.removeCallbacks(sample);pendingSample=null;
                js("window.practiceEvent && window.practiceEvent({kind:'paused',id:"
                    +JSONObject.quote(id)+",duration:"+elapsed+"})");
            }else{
                recorder.resume();since=SystemClock.elapsedRealtime();paused=false;
                main.post(sample);event("resumed",id,"");
            }
        }catch(RuntimeException ex){finishRecording(false);}
    }

    private void finishRecording(boolean discard) {
        if(active==null)return;
        String id=active;active=null;
        main.removeCallbacks(sample);pendingSample=null;
        long duration = prepared ? Math.min(MAX_MS,elapsed+(paused?0:SystemClock.elapsedRealtime()-since)) : 0;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        boolean ok=prepared;
        boolean stopFailed=false;
        prepared=false;
        if(recorder!=null) {
            try {if(ok)recorder.stop();}catch(RuntimeException ex){stopFailed=true;}
            try {recorder.release();}catch(RuntimeException ignored){}
            recorder=null;
        }
        File f=takeFile(id);
        // When the system has already stopped at its limit, stop() may
        // fail although the file was finalized. Check the AAC container.
        if (ok && !discard && f.length()>=16 && f.length()<=MAX_BYTES) {
            long measured=durationOf(f);
            if (measured>0) duration=Math.min(measured, MAX_MS);
            else if (stopFailed) ok=false;
        }
        if(discard || !ok || duration<1000 || f.length()<16 || f.length()>MAX_BYTES) {
            f.delete();
            if(!discard)event("error",id,"这段录音太短或被中断，请至少朗读一秒再结束。");
            return;
        }
        boolean stored=pending.edit().putString("id",id).putLong("ms",duration)
            .putLong("savedAt",System.currentTimeMillis()).putString("context",recordingContext).commit();
        if(!stored) event("notice","","本机空间不足，请尽快导出这段录音");
        js("window.practiceEvent && window.practiceEvent({kind:'ready',id:"+JSONObject.quote(id)+
            ",duration:"+duration+",bytes:"+f.length()+"})");
    }

    private long durationOf(File file) {
        MediaMetadataRetriever info=null;
        try {
            info=new MediaMetadataRetriever();
            info.setDataSource(file.getAbsolutePath());
            if (!"yes".equals(info.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))) return 0;
            return Long.parseLong(info.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
        } catch (RuntimeException ignored) {
            return 0;
        } finally {
            if (info!=null) try { info.release(); } catch (Exception ignored) { }
        }
    }

    private void restore() {
        String id=pending.getString("id","");
        if(!valid(id)||active!=null)return;
        long bytes=takeFile(id).length();
        if(bytes<16||bytes>MAX_BYTES) {bridge.release(id);return;}
        js("window.dispatchEvent(new CustomEvent('restore-practice',{detail:{id:"+JSONObject.quote(id)+
            ",duration:"+pending.getLong("ms",0)+",savedAt:"+pending.getLong("savedAt",0)+",bytes:"+bytes+"}}))");
    }

    private void backupReady(String id, byte[] data, boolean cancelled) {
        if (destroyed || id == null || !id.equals(importing)) return;
        importBytes=data;
        if (data==null) importing=null;
        int size=data==null?(cancelled?0:-1):data.length;
        js("window.dispatchEvent(new CustomEvent('practice-backup',{detail:{id:"+JSONObject.quote(id)+",bytes:"+size+"}}))");
        if (data!=null) main.postDelayed(()->bridge.releaseBackup(id),120000);
    }
    private void openBackup(String id) {
        if (!valid(id) || importing!=null || !foreground || recorder!=null) {
            if (valid(id)) js("window.dispatchEvent(new CustomEvent('practice-backup',{detail:{id:"+JSONObject.quote(id)+",bytes:-1}}))");
            return;
        }
        importing=id;
        importBytes=null;
        try {
            Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_LOCAL_ONLY,true);
            startActivityForResult(intent,IMPORT);
        } catch (RuntimeException error) { backupReady(id,null,false); }
    }
    private void loadBackup(String id,Uri file) {
        if(id==null || !id.equals(importing))return;
        if(!"content".equals(file.getScheme())) {backupReady(id,null,false);return;}
        // Only a document explicitly selected in the system picker. No persisted grants.
        new Thread(()->{
            try(InputStream stream=getContentResolver().openInputStream(file)){
                if (stream==null)throw new IOException();
                ByteArrayOutputStream out=new ByteArrayOutputStream();
                byte[] block=new byte[32768];
                byte[] prefix={'D','S','P','B','K','0','0','1'};
                for(byte b:prefix){
                    if(stream.read()!=b)throw new IOException();
                    out.write(b);
                }
                int size;
                while((size=stream.read(block))!=-1){
                    if(size==0 || out.size()+size>MAX_BYTES || !id.equals(importing))throw new IOException();
                    out.write(block,0,size);
                }
                byte[] bytes=out.toByteArray();
                main.post(()->backupReady(id,bytes,false));
            }catch(IOException|RuntimeException error){main.post(()->backupReady(id,null,false));}
        },"ReadPracticeBackup").start();
    }

    private void exportResult(String id,String status) {
        if (destroyed) return;
        if (id == null) {
            String message="verified".equals(status)?"录音已导出":
                "cancelled".equals(status)?"已取消导出":"导出失败，请检查空间和文件权限";
            event("notice","",message);
            return;
        }
        js("window.dispatchEvent(new CustomEvent('practice-export',{detail:{id:"+JSONObject.quote(id)+
            ",status:"+JSONObject.quote(status)+"}}))");
    }

    private void pick(String name,String type,byte[] data,String id) {
        if(exportBytes!=null || data.length<1 || data.length>MAX_BYTES || !foreground) {
            exportResult(id,"failed");return;
        }
        exportBytes=data;
        exportId=id;
        try{
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(type).putExtra(Intent.EXTRA_TITLE,name).putExtra(Intent.EXTRA_LOCAL_ONLY,true);
            startActivityForResult(intent,EXPORT);
        }catch(RuntimeException ex){
            exportBytes=null;exportId=null;exportResult(id,"failed");
        }
    }
    @Override protected void onActivityResult(int code,int result,Intent data) {
        super.onActivityResult(code,result,data);
        if(code==IMPORT) {
            if(result!=RESULT_OK||data==null||data.getData()==null)backupReady(importing,null,true);
            else loadBackup(importing,data.getData());
            return;
        }
        if(code!=EXPORT)return;
        final String id=exportId;exportId=null;
        byte[] bytes=exportBytes;exportBytes=null;
        if(bytes==null){event("notice","","导出已中断，请重新选择文件");return;}
        if(result!=RESULT_OK){exportResult(id,"cancelled");return;}
        Uri file=data==null?null:data.getData();
        if(file==null || !"content".equals(file.getScheme())){exportResult(id,"failed");return;}
        new Thread(()->{
            try(OutputStream stream=getContentResolver().openOutputStream(file,"wt")) {
                if(stream==null)throw new IOException();
                stream.write(bytes);stream.flush();
            } catch(IOException|RuntimeException ex){
                main.post(()->exportResult(id,"failed"));return;
            }
            // A picker may create an empty placeholder. Only report a verified
            // backup after closing the writer and checking all bytes through EOF.
            if(id!=null) {
                try(InputStream input=getContentResolver().openInputStream(file)){
                    if(input==null){main.post(()->exportResult(id,"unverified"));return;}
                    if(!SavedArchive.matches(input,bytes)){
                        main.post(()->exportResult(id,"failed"));return;
                    }
                }catch(IOException|RuntimeException error){
                    main.post(()->exportResult(id,"unverified"));return;
                }
            }
            main.post(()->exportResult(id,"verified"));
        },"ExportAudio").start();
    }

    @Override protected void onResume() {
        super.onResume();foreground=true;
        if(web!=null)web.onResume();
        if(requested!=null && checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED) {
            String id=requested;requested=null;begin(id);
        }
    }
    @Override protected void onPause() {
        foreground=false;
        player.stop(null);
        js("window.dispatchEvent(new Event('stop-practice-audio'))");
        if(speaking!=null)event("speechEnd",speaking,"");
        quiet();
        finishRecording(false);
        js("document.querySelectorAll('audio').forEach(a=>a.pause())");
        if(web!=null)web.onPause();
        super.onPause();
    }
    @Override protected void onStop() {
        super.onStop();
        if(requested!=null) {event("error",requested,"已离开练习页，请重新点击录音");requested=null;}
    }
    @Override public void onBackPressed() {
        if(web==null){super.onBackPressed();return;}
        web.evaluateJavascript("!!(window.onPracticeBack && window.onPracticeBack())",handled->{
            if(!"true".equals(handled)&&active==null&&!isFinishing())finish();
        });
    }
    @Override protected void onDestroy() {
        destroyed=true;requested=null;
        importing=null;importBytes=null;exportBytes=null;exportId=null;
        finishRecording(false);
        main.removeCallbacksAndMessages(null);
        if(tts!=null){quiet();tts.shutdown();tts=null;}
        if(web!=null){
            web.removeJavascriptInterface("PracticeAndroid");
            container.removeView(web);web.destroy();web=null;
        }
        super.onDestroy();
    }

    private final class Bridge {
        private ByteArrayOutputStream buffer;
        private String name,mime,playId;
        private byte[] playBytes;
        private int playOffset;
        @JavascriptInterface public void beginPlay(String id, int size) {
            playBytes=null;
            playId=null;
            if(!valid(id) || size<16 || size>MAX_BYTES) return;
            playId=id;
            playBytes=new byte[size];
            playOffset=0;
        }
        @JavascriptInterface public boolean addPlayData(String id, String block) {
            if(playBytes==null || !playId.equals(id) || block==null || block.length()>32768) return false;
            try {
                byte[] chunk=Base64.decode(block, Base64.NO_WRAP);
                if(playOffset+chunk.length>playBytes.length) return false;
                System.arraycopy(chunk,0,playBytes,playOffset,chunk.length);
                playOffset+=chunk.length;
                return true;
            } catch (IllegalArgumentException ignored) {return false;}
        }
        @JavascriptInterface public void play(String id,int position,double rate) {
            if(!valid(id))return;
            if(!id.equals(playId) || playBytes==null || playBytes.length!=playOffset) {
                post(()->playbackEvent(id,"failed",0));
                return;
            }
            byte[] bytes=playBytes;
            playId=null;
            playBytes=null;
            post(()->{
                if(!foreground || recorder!=null) {
                    playbackEvent(id,"unavailable",position);
                    return;
                }
                quiet();
                player.play(id,bytes,position,(float)rate);
            });
        }
        @JavascriptInterface public void stopPlay(String id) {
            if(!valid(id)) return;
            if(id.equals(playId)) {playId=null;playBytes=null;}
            post(()->player.stop(id));
        }
        @JavascriptInterface public void changePlay(String id,int position,double rate) {
            if(valid(id))post(()->player.change(id,position,(float)rate));
        }
        private void post(Runnable work) {main.post(()->{if(!destroyed)work.run();});}
        @JavascriptInterface public void start(String id,String contextJson){post(()->beginRequest(id,contextJson));}
        @JavascriptInterface public String context(String id){
            return valid(id)&&id.equals(pending.getString("id",""))?pending.getString("context",""):"";
        }
        @JavascriptInterface public void stop(String id){post(()->{if(valid(id)&&id.equals(active))finishRecording(false);});}
        @JavascriptInterface public void pause(String id,boolean value){post(()->pauseRecording(id,value));}
        @JavascriptInterface public void cancel(String id){post(()->{
            if(!valid(id))return;
            if(id.equals(requested))requested=null;
            if(id.equals(active))finishRecording(true);
        });}
        @JavascriptInterface public void restore(){post(MainActivity.this::restore);}
        @JavascriptInterface public String read(String id, int start) {
            if(!valid(id)||start<0||start>=MAX_BYTES||!id.equals(pending.getString("id","")))return "";
            try(RandomAccessFile file=new RandomAccessFile(takeFile(id),"r")) {
                file.seek(start);byte[] block=new byte[49152];
                int n=file.read(block);
                return n<=0?"":Base64.encodeToString(block,0,n,Base64.NO_WRAP);
            }catch(IOException e){return "";}
        }
        @JavascriptInterface public void release(String id) {
            if(valid(id)&&id.equals(pending.getString("id",""))){
                File f=takeFile(id);
                if(!f.exists()||f.delete())pending.edit().clear().commit();
            }
        }
        @JavascriptInterface public void quiet(){post(MainActivity.this::quiet);}
        @JavascriptInterface public void speak(String text,String lang,double rate) {
            post(()->MainActivity.this.speak(text,lang,(float)rate));
        }
        @JavascriptInterface public void pickBackup(String id){post(()->openBackup(id));}
        @JavascriptInterface public String readBackup(String id,int offset){
            byte[] data=importBytes;
            if(data==null || !valid(id) || !id.equals(importing) || offset<0 || offset>=data.length)return "";
            return Base64.encodeToString(data,offset,Math.min(49152,data.length-offset),Base64.NO_WRAP);
        }
        @JavascriptInterface public void releaseBackup(String id){
            if(valid(id) && id.equals(importing)){importBytes=null;importing=null;}
        }
        @JavascriptInterface public void exportFile(String title,String type) {
            buffer=null;
            if(title==null || type==null || title.length()>110)return;
            if(!type.matches("audio/(mp4|webm|ogg)") && !("application/octet-stream".equals(type)&&title.endsWith(".speechpack")))return;
            name=title;mime=type;buffer=new ByteArrayOutputStream();
        }
        @JavascriptInterface public void writeChunk(String data) {
            if(buffer==null||data==null||data.length()>32768){buffer=null;return;}
            try {
                byte[] part=Base64.decode(data, Base64.NO_WRAP);
                if(buffer.size()+part.length>MAX_BYTES){buffer=null;return;}
                buffer.write(part,0,part.length);
            }catch(IllegalArgumentException ex){buffer=null;}
        }
        @JavascriptInterface public void finishFile(String requestId){
            final String id=valid(requestId)?requestId:null;
            if(buffer==null || ("application/octet-stream".equals(mime)!=(id!=null))){
                buffer=null;post(()->exportResult(id,"failed"));return;
            }
            final byte[] data=buffer.toByteArray();buffer=null;
            final String title=name,type=mime;
            post(()->pick(title,type,data,id));
        }
        @JavascriptInterface public void openSettings(){
            post(()->{try{startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:"+getPackageName())));}catch(RuntimeException ex){event("notice","","请在系统设置中管理应用权限");}});
        }
        @JavascriptInterface public void setDark(boolean dark){post(()->applyDark(dark));}
    }
}
