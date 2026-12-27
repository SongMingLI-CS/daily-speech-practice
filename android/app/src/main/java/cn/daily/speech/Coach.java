package cn.daily.speech;

import static cn.daily.speech.Palette.*;

import static cn.daily.speech.MainActivity.*;
import android.app.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

final class Coach {
    final MainActivity a;
    Importer importer;
    boolean importsOnly;int amount=1;
    String origin(JSONObject j){int g=j.optInt("set",-1);return g<0?(j.optBoolean("imported")?"导入题库":"AI 专项"):names[g];}
    final ArrayList<JSONObject> bank=new ArrayList<>();
    final String[] names={"Learning","City life","Technology"};
    JSONObject q;
    int part,group;
    boolean mock,preparing;
    long until;
    TextView counter;
    MainActivity.Wave meter;
    String lastId="";
    Coach(MainActivity host){
        a=host;importer=new Importer(this);
        try{
            int i=0;
            for(String row:a.read("ielts.txt").trim().split("\n")){
                String[] fields=row.split("[|]");
                bank.add(new JSONObject().put("part",Integer.parseInt(fields[0])).put("title",fields[1])
                    .put("text",fields[2]).put("tip",fields[3]).put("set",i++/10)
                    .put("cue",fields.length==5?fields[4].replace("~","\n• "):""));
            }
            JSONArray extra=new JSONArray(a.prefs.getString("ielts","[]"));
            for(int n=0;n<extra.length();n++)bank.add(extra.getJSONObject(n));
        }catch(Exception ex){throw new IllegalStateException(ex);}
        select(bank.get(0));
        String id=a.prefs.getString("recentQ","");
        for(JSONObject item:bank)if(item.optString("title").equals(id))select(item);
        mock=a.prefs.getBoolean("mock",false)&&bank.indexOf(q)<30;
    }
    void select(JSONObject item){
        cancelPrep();q=item;part=q.optInt("part");group=q.optInt("set",-1);
        a.prefs.edit().putString("recentQ",question()).apply();
    }
    String question(){return q.optString("title");}
    String name(){return origin(q);}
    void setMock(boolean on){mock=on;a.prefs.edit().putBoolean("mock",on).apply();}
    int limit(){return part==2?120:part==1?48:60;}
    void next(){
        int i=bank.indexOf(q);
        if(mock){
            if(i%10==9){setMock(false);a.note("本套已完成，可在记录中逐题回听");a.show(2);return;}
            select(bank.get(i+1));
        }else{
            for(int j=1;j<=bank.size();j++){
                JSONObject n=bank.get((i+j)%bank.size());
                if(n.optInt("part")==part&&(!q.optBoolean("imported")||n.optBoolean("imported"))){select(n);break;}
            }
        }
        a.show(0);
    }
    void switchPart(int p){
        if(p!=part)for(JSONObject n:bank)if(n.optInt("part")==p&&n.optInt("set")==Math.max(group,0)){select(n);break;}
        a.show(a.page);
    }
    void tabs(){
        LinearLayout row=a.box(a.body,true,0,0);
        for(int i=1;i<=3;i++){
            int p=i;a.button(row,"Part "+i,i==part?SOFT:CARD,i==part?ACCENT:MUTED,()->switchPart(p));
        }
        a.gap(a.body,14);
    }
    void cancelPrep(){
        preparing=false;a.handler.removeCallbacks(tock);
    }
    final Runnable tock=new Runnable(){
        public void run(){
            if(!preparing)return;
            long left=until-SystemClock.elapsedRealtime();
            if(left<=0){cancelPrep();a.note("准备时间到，点击开始作答");a.show(0);return;}
            counter.setText("准备中    "+a.clock(left+999));a.handler.postDelayed(this,250);
        }
    };
    void prep(){
        until=SystemClock.elapsedRealtime()+60000;preparing=true;a.show(0);tock.run();
    }
    void answer(){
        ScrollView sc=new ScrollView(a);
        LinearLayout b=a.box(null,false,0,20);sc.addView(b);
        a.label(b,question(),17,INK,true);a.gap(b,14);
        a.label(b,q.optString("text").isEmpty()?"这道导入题未附参考回答，请结合录音复盘。":q.optString("text"),17,INK,false).setLineSpacing(a.dp(5),1.08f);
        a.gap(b,16);a.label(b,q.optString("tip"),15,ACCENT,true);
        a.gap(b,12);a.label(b,"回听自查    ·    是否连贯、有例子？用词是否准确？时态和句型是否自然？重音是否清楚？",14,MUTED,false);
        new AlertDialog.Builder(a).setTitle("参考回答  ·  Part "+part).setView(sc).setPositiveButton("返回练习",null).show();
    }
    void render(String stats){
        LinearLayout b=a.body;boolean recording=a.recorder!=null;
        int index=bank.indexOf(q)%10+1;
        if(!recording&&!preparing){
            LinearLayout heading=a.box(b,true,0,0);
            TextView headline=a.label(heading,mock?"分段模考":"雅思口语",28,INK,true);
            headline.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
            TextView aim=a.label(heading,"目标  6.5–7.0",13,ACCENT,true);
            aim.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
            aim.setBackground(a.bg(SOFT,18));aim.setPadding(a.dp(13),a.dp(7),a.dp(13),a.dp(7));
            a.gap(b,4);a.label(b,stats,14,MUTED,false);a.gap(b,16);
            if(!mock)tabs();
            else{
                LinearLayout line=a.box(b,true,0,0);
                for(int i=1;i<=10;i++){
                    View v=new View(a);v.setBackground(a.bg(i<=index?ACCENT:EDGE,4));
                    LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0,a.dp(5),1);lp.rightMargin=a.dp(3);line.addView(v,lp);
                }
                a.gap(b,14);
            }
        }
        LinearLayout panel=a.box(b,false,CARD,21);
        a.label(panel,"PART "+part+"    /    "+name().toUpperCase(Locale.US)+(mock?"     "+index+" / 10":""),13,ACCENT,true);
        a.gap(panel,12);a.label(panel,question(),part==2?21:25,INK,true).setLineSpacing(a.dp(3),1.03f);
        if(part==2&&!q.optString("cue").isEmpty()){a.gap(panel,12);a.label(panel,"• "+q.optString("cue"),16,INK,false);}
        a.gap(panel,14);
        if(recording){meter=a.new Wave();panel.addView(meter,-1,a.dp(30));a.wave=meter;}
        else {
            if(!preparing){panel.addView(new Components.Lines(a),-1,a.dp(part==2?36:58));a.gap(panel,8);}
            a.label(panel,part==2?"准备 1 分钟    ·    作答 1–2 分钟":"单题练习上限    "+limit()+" 秒",14,MUTED,false);}
        a.gap(b,14);
        if(recording){
            a.time=a.label(b,"",23,INK,true);a.time.setGravity(Gravity.CENTER);a.gap(b,8);
            a.button(b,"结束作答并保存",ACCENT,ON_ACCENT,()->a.finishRecording(true));a.gap(b,7);
            a.button(b,"放弃本次",PAPER,RED,()->a.finishRecording(false));return;
        }
        if(preparing){
            counter=a.label(b,"准备中    01:00",23,INK,true);counter.setGravity(Gravity.CENTER);
            a.label(b,"用纸记下几个关键词，倒计时结束后手动开始录音。",14,MUTED,false);a.gap(b,12);
        }
        if(part==2&&!preparing){
            a.button(b,"开始 1 分钟准备",SOFT,ACCENT,this::prep);a.gap(b,8);
        }
        TextView record=a.button(b,"●    开始作答",ACCENT,ON_ACCENT,()->{cancelPrep();a.record();});
        record.setMinHeight(a.dp(55));record.setTextSize(17);
        if(preparing)return;
        a.gap(b,10);
        if(mock){
            a.button(b,"退出模考",CARD,RED,()->{setMock(false);a.show(0);});
            a.gap(b,10);a.label(b,"逐题录音，保存后进入下一题。按返回键可暂时离开，录音保留在记录中。",14,MUTED,false);
        }else{
            LinearLayout row=a.box(b,true,0,0);
            a.button(row,"参考回答",CARD,ACCENT,this::answer);a.button(row,"换一题  ›",CARD,ACCENT,this::next);
            a.gap(b,12);a.label(b,"作答后可在记录中查看 AI 评分与建议",13,MUTED,false).setGravity(Gravity.CENTER);
            a.gap(b,20);
            LinearLayout mockCard=a.box(b,false,CARD,16);
            LinearLayout mockHead=a.box(mockCard,true,0,0);
            TextView mockName=a.label(mockHead,"分段模考",18,INK,true);
            mockName.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
            TextView go=a.label(mockHead,"选择套题  ›",14,ACCENT,true);
            go.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
            a.gap(mockCard,4);a.label(mockCard,"3 套原创题  ·  每套 10 题  ·  逐题回听",14,MUTED,false);
            mockCard.setContentDescription("分段模考，选择套题");mockCard.setOnClickListener(v->new AlertDialog.Builder(a).setTitle("选择一套模拟练习")
                .setItems(new String[]{"01    学习与技能","02    城市与公共空间","03    科技与生活"},(d,i)->{
                    setMock(true);select(bank.get(i*10));a.show(0);
                }).show());
            a.gap(b,10);a.button(b,"中英文朗读练习",PAPER,ACCENT,()->{a.reading=true;a.show(0);});
        }
    }
    void review(String id){
        lastId=id;
        if(mock){next();return;}
        a.show(2);
    }
    void bankPage(){
        a.title(a.calendar.selected+"    /    目标 6.5–7.0","雅思题库");
        tabs();
        LinearLayout tools=a.box(a.body,true,0,0);
        a.button(tools,"导入题库",SOFT,ACCENT,importer::menu);
        a.button(tools,importsOnly?"显示全部":"只看导入",CARD,ACCENT,()->{importsOnly=!importsOnly;a.show(1);});
        a.gap(a.body,12);
        EditText topic=a.input("自选主题，如城市交通、教育",false);
        a.gap(a.body,9);
        LinearLayout amounts=a.box(a.body,true,0,0);
        for(int n:new int[]{1,3,5})a.button(amounts,n+" 题",amount==n?SOFT:CARD,amount==n?ACCENT:MUTED,()->{
            if(!a.busy){amount=n;for(int k=0;k<3;k++){TextView v=(TextView)amounts.getChildAt(k);
                boolean active=v.getText().toString().startsWith(""+n);v.setBackground(a.bg(active?SOFT:CARD,15));v.setTextColor(active?ACCENT:MUTED);}}
        });
        a.gap(a.body,8);
        a.button(a.body,a.busy?"生成中…":"生成 Part "+part+" 新题与参考回答",ACCENT,ON_ACCENT,()->{
            if(a.busy)return;
            if(!a.prefs.contains("key")){a.note("请先填写 DeepSeek Key");a.show(3);return;}
            String s=topic.getText().toString().trim();a.generate(s.isEmpty()?"日常生活":s);
        });
        a.gap(a.body,10);a.label(a.body,"按 API 用量计费。生成后可在日历所选日期查看。",13,MUTED,false);
        for(int i=bank.size()-1;i>=0;i--){
            JSONObject j=bank.get(i);if(j.optInt("part")!=part||(importsOnly&&!j.optBoolean("imported")))continue;
            a.gap(a.body,10);LinearLayout c=a.box(a.body,false,CARD,15);
            a.label(c,origin(j)+(a.prefs.getInt("count:"+j.optString("title"),0)>0?"    ·    已练":""),13,ACCENT,true);
            a.gap(c,4);a.label(c,j.optString("title"),17,INK,true);
            c.setOnClickListener(v->{select(j);a.show(0);});
        }
    }
}
