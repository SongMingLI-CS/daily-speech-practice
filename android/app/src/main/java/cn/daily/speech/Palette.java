package cn.daily.speech;

import android.view.View;
import android.widget.*;
import android.graphics.drawable.GradientDrawable;
import android.content.res.ColorStateList;
import android.graphics.Color;

/** Roles are shared by all native screens, including charts and the recording meter. */
final class Palette {
    static int PAPER,CARD,INK,MUTED,ACCENT,ON_ACCENT,SOFT,EDGE,WAVE,MARK,RED,DISABLED;
    static final String[] NAMES={"清爽蓝白","深海夜间","薄荷浅绿"};
    static final int[][] SETS={
        {0xfff2f6fc,0xffffffff,0xff102442,0xff50647e,0xff165cde,0xffffffff,
         0xffdeebff,0xffd7e4f7,0xff10ade6,0xfffce7be,0xffb33145,0xff73819a},
        {0xff0d1628,0xff192740,0xfff1f6ff,0xffb5c6de,0xff8abaff,0xff091932,
         0xff203d63,0xff344865,0xff52d5ea,0xff684627,0xffff9ca6,0xff899bb4},
        {0xfff1f8f5,0xffffffff,0xff123730,0xff46665f,0xff066a57,0xffffffff,
         0xffd5f1e8,0xffcfe6de,0xff1dbfac,0xffffebc9,0xffae3244,0xff708881}
    };
    static int current;
    static void apply(MainActivity a,int id){
        current=id>=0&&id<SETS.length?id:0;
        int[] s=SETS[current];
        PAPER=s[0];CARD=s[1];INK=s[2];MUTED=s[3];ACCENT=s[4];ON_ACCENT=s[5];
        SOFT=s[6];EDGE=s[7];WAVE=s[8];MARK=s[9];RED=s[10];DISABLED=s[11];
        boolean night=current==1;
        a.setTheme(night?android.R.style.Theme_Material_NoActionBar:android.R.style.Theme_Material_Light_NoActionBar);
        a.getWindow().setStatusBarColor(PAPER);a.getWindow().setNavigationBarColor(CARD);
        a.getWindow().getDecorView().setSystemUiVisibility(night?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    }
    static void picker(MainActivity a){
        a.label(a.body,"外观",18,INK,true);a.gap(a.body,9);
        LinearLayout row=a.box(a.body,true,0,0);
        for(int i=0;i<SETS.length;i++){
            int id=i;boolean active=i==current;
            TextView t=a.button(row,NAMES[i],CARD,active?ACCENT:MUTED,()->{
                if(id==current)return;
                a.prefs.edit().putInt("palette",id).apply();
                apply(a,id);a.show(3);
            });
            t.setSelected(active);t.setTextSize(14);
            int[] s=SETS[i];
            GradientDrawable swatch=new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{s[4],s[8]});
            swatch.setBounds(0,0,a.dp(48),a.dp(13));swatch.setCornerRadius(a.dp(8));
            t.setCompoundDrawables(null,swatch,null,null);t.setCompoundDrawablePadding(a.dp(7));
            t.setPadding(a.dp(2),a.dp(13),a.dp(2),a.dp(12));
            GradientDrawable tile=a.bg(CARD,15);
            tile.setStroke(a.dp(active?2:1),active?ACCENT:EDGE);t.setBackground(tile);
        }
        a.gap(a.body,22);
    }
}
