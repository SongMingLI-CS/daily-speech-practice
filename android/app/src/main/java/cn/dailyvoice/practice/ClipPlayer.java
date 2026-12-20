package cn.dailyvoice.practice;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaDataSource;
import android.media.MediaPlayer;
import android.os.Handler;

/** An in-memory AAC player for offline recordings, without paths, URIs or a server. */
final class ClipPlayer {
    interface Listener { void changed(String id, String state, int position); }

    private final Handler main;
    private final Listener listener;
    private final AudioManager manager;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private AudioFocusRequest focus;
    private MediaPlayer player;
    private String current;
    private int offset;
    private float rate;
    private boolean ready;

    ClipPlayer(Context ctx, Handler handler, Listener listener) {
        main = handler;
        this.listener = listener;
        manager = (AudioManager)ctx.getSystemService(Context.AUDIO_SERVICE);
    }

    private static final class MemorySource extends MediaDataSource {
        private final byte[] data;
        MemorySource(byte[] bytes) { data = bytes; }
        @Override public long getSize() { return data.length; }
        @Override public int readAt(long position, byte[] target, int start, int length) {
            if (position < 0 || position >= data.length) return -1;
            int count = Math.min(data.length - (int)position, length);
            System.arraycopy(data, (int)position, target, start, count);
            return count;
        }
        @Override public void close() { }
    }

    private int position() {
        if (player!=null && ready) {
            try {return Math.max(0, player.getCurrentPosition());} catch (RuntimeException ignored) { }
        }
        return offset;
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (player==null || !ready) return;
            int ms = position();
            if (ms != offset) {
                offset = ms;
                listener.changed(current,"playing",ms);
            }
            main.postDelayed(this,300);
        }
    };

    void stop(String id) {
        if (id == null || id.equals(current)) finish("paused");
    }

    private void finish(String state) {
        if (current==null) return;
        String id = current;
        int ms = "ended".equals(state) ? 0 : position();
        current=null;
        ready=false;
        main.removeCallbacks(tick);
        if (player!=null) {
            try { player.release(); } catch (RuntimeException ignored) { }
            player=null;
        }
        if (focus!=null) {
            try { manager.abandonAudioFocusRequest(focus); } catch (RuntimeException ignored) { }
            focus=null;
        }
        listener.changed(id,state,ms);
    }

    private void speed() {
        if (!ready || player==null) return;
        try {player.setPlaybackParams(player.getPlaybackParams().setSpeed(rate));}
        catch (RuntimeException unsupported) {
            rate=1f;
            listener.changed(current,"normalSpeed",position());
        }
    }

    void change(String id,int ms,float value) {
        if (!id.equals(current)) return;
        if (ms>=0) {
            offset=ms;
            if (ready) {
                try { player.seekTo(ms,MediaPlayer.SEEK_CLOSEST); }
                catch (RuntimeException failure) { finish("failed"); }
            }
        }
        if (value > 0 && value <= 1.5f) {rate=value; speed();}
    }

    void play(String id, byte[] bytes, int ms, float value) {
        stop(null);
        current=id;
        offset=Math.max(0,ms);
        rate=(value>=0.75f && value<=1.5f)?value:1f;
        try {
            focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attributes)
                .setOnAudioFocusChangeListener(change -> {
                    if(change<0 && id.equals(current)) stop(id);
                },main).build();
            if(manager.requestAudioFocus(focus)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                finish("unavailable");
                return;
            }
            player=new MediaPlayer();
            player.setAudioAttributes(attributes);
            player.setDataSource(new MemorySource(bytes));
            player.setOnPreparedListener(p -> {
                if(p!=player) return;
                try {
                    ready=true;
                    if (offset>0 && offset<p.getDuration()) p.seekTo(offset,MediaPlayer.SEEK_CLOSEST);
                    p.start();
                    if (rate!=1f) speed();
                    listener.changed(id,"playing",offset);
                    main.postDelayed(tick,300);
                } catch (RuntimeException failure) {finish("failed");}
            });
            player.setOnCompletionListener(p -> {if (p==player) finish("ended");});
            player.setOnErrorListener((p,what,extra) -> {
                if(p==player) finish("failed");
                return true;
            });
            player.prepareAsync();
        } catch (Exception failure) {finish("failed");}
    }
}
