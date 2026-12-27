package cn.daily.speech;

import static cn.daily.speech.Palette.*;

import android.app.*;
import android.os.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.media.*;
import android.net.Uri;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.json.*;

public class MainActivity extends Activity {
    Feedback feedback; Coach coach; boolean reading; PracticeDays calendar; String recordingDay;
    SharedPreferences prefs;
    LinearLayout body;
    ArrayList<JSONObject> library=new ArrayList<>();
    JSONObject lesson;
    int page,language;
    boolean busy,paused;
    MediaRecorder recorder;
    MediaPlayer player;
    Handler handler=new Handler(Looper.getMainLooper());
    long start,elapsed;
    TextView time,playButton;
    File temp;
    String stamp;
    Wave wave;
    int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    void note(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    GradientDrawable bg(int c,int radius){
        GradientDrawable d=new GradientDrawable();d.setColor(c);d.setCornerRadius(dp(radius));return d;
    }
    LinearLayout box(LinearLayout parent,boolean row,int color,int pad){
        LinearLayout v=new LinearLayout(this);v.setOrientation(row?0:1);
        v.setGravity(Gravity.CENTER_VERTICAL);v.setPadding(dp(pad),dp(pad),dp(pad),dp(pad));
        if(color!=0){
            GradientDrawable surface=bg(color,20);
            if(color==CARD&&pad>5)surface.setStroke(dp(1),EDGE);
            v.setBackground(surface);
        }
        if(parent!=null)parent.addView(v,new LinearLayout.LayoutParams(-1,-2));
        return v;
    }
    void gap(LinearLayout p,int h){p.addView(new View(this),1,dp(h));}
    TextView label(LinearLayout p,String s,int size,int color,boolean bold){
        TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);
        if(bold)t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(dp(2),1.06f);
        p.addView(t,new LinearLayout.LayoutParams(-1,-2));return t;
    }
    TextView button(LinearLayout p,String s,int back,int fg,Runnable action){
        TextView t=label(p,s,15,fg,true);t.setGravity(Gravity.CENTER);t.setMinHeight(dp(50));
        t.setPadding(dp(5),dp(8),dp(5),dp(8));t.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf((ACCENT&0x00ffffff)|0x22000000),bg(back,13),null));
        if(p.getOrientation()==0){
            LinearLayout.LayoutParams l=new LinearLayout.LayoutParams(0,-2,1);
            if(p.getChildCount()>1)l.leftMargin=dp(7);t.setLayoutParams(l);
        }
        t.setOnClickListener(v->action.run());return t;
    }
    EditText input(String hint,boolean secret){
        EditText e=new EditText(this);e.setHint(hint);e.setSingleLine();e.setTextSize(16);
        e.setTextColor(INK);e.setHintTextColor(MUTED);e.setPadding(dp(13),dp(13),dp(13),dp(13));
        GradientDrawable field=bg(CARD,12);field.setStroke(dp(1),EDGE);
        e.setBackground(field);e.setHighlightColor(SOFT);e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(256)});
        if(secret){e.setInputType(129);e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);}
        body.addView(e,-1,-2);return e;
    }
    String read(String name)throws Exception{
        try(Scanner s=new Scanner(getAssets().open(name),"UTF-8")){return s.useDelimiter("\\A").next();}
    }
    void load(){
        library.clear();
        try{
            JSONArray arr=new JSONArray(prefs.getString("library","[]"));
            for(int i=0;i<arr.length();i++)library.add(arr.getJSONObject(i));
            library.add(new JSONObject(read("example.json")).put("lang",0));
            for(String line:read("lessons.txt").trim().split("\n")){
                String[] a=line.split("[|]");
                for(int i=0;i<2;i++)library.add(new JSONObject().put("title",a[i*2]).put("text",a[i*2+1])
                    .put("lang",i).put("pair",a[0]).put("tip","先慢读一遍，在标点处换气，再用自然语速复述。"));
            }
        }catch(Exception e){note("素材加载失败");}
    }
    void choose(int delta){
        ArrayList<JSONObject> list=new ArrayList<>();
        for(JSONObject j:library)if(j.optInt("lang")==language)list.add(j);
        int idx=list.indexOf(lesson);
        if(idx<0)idx=(int)(LocalDate.now().toEpochDay()%list.size());
        lesson=list.get((idx+delta)%list.size());
    }
    public void onCreate(Bundle state){
        super.onCreate(state);
        prefs=getSharedPreferences("local",0);language=prefs.getInt("lang",1);load();
        try{lesson=new JSONObject(prefs.getString("last",""));}catch(Exception ignored){}
        if(lesson!=null)for(JSONObject j:library)if(j.optString("text").equals(lesson.optString("text")))lesson=j;
        if(!LocalDate.now().toString().equals(prefs.getString("day","")))lesson=null;choose(0);
        feedback=new Feedback(this);calendar=new PracticeDays(this);coach=new Coach(this);
        Palette.apply(this,prefs.getInt("palette",0));
        show(0);
    }
    void show(int target){
        stopPlayer();page=target;calendar.refresh();
        if(target!=0)coach.cancelPrep();
        if(target!=0&&coach.mock)coach.setMock(false);
        LinearLayout root=box(null,false,PAPER,0);root.setBackgroundColor(PAPER);
        if(Build.VERSION.SDK_INT>=35)root.setOnApplyWindowInsetsListener((v,i)->{
            android.graphics.Insets b=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(b.left,b.top,b.right,b.bottom);return i;
        });
        ScrollView scroll=new ScrollView(this);
        root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        body=box(null,false,0,20);scroll.addView(body);
        if(page==0)home();else if(page==1){if(reading)libraryPage();else coach.bankPage();}else if(page==2)records();else if(page==4)calendar.calendar();else if(page==5)feedback.render();else settings();
        gap(body,16);
        if(recorder==null&&!coach.preparing&&!coach.mock){
            Components.nav(this,root);
        }
        setContentView(root);
    }
    void title(String subtitle,String name){
        label(body,subtitle,13,MUTED,true);gap(body,4);label(body,name,29,INK,true);gap(body,18);
    }
    void languageBar(){
        LinearLayout r=box(body,true,0,0);
        for(int i=0;i<2;i++){
            int n=1-i;
            button(r,n==0?"中文":"English",n==language?SOFT:CARD,n==language?ACCENT:MUTED,()->{
                if(language!=n){language=n;
                    String pair=lesson.optString("pair");
                    lesson=null;
                    if(!pair.isEmpty())for(JSONObject item:library)
                        if(item.optInt("lang")==n && pair.equals(item.optString("pair")))lesson=item;
                    choose(0);show(page);}
            });
        }
        if(page==0)button(r,"换一篇",CARD,ACCENT,()->{choose(1);show(0);});
        gap(body,15);
    }
    void home(){
        prefs.edit().putInt("lang",language).putString("last",lesson.toString()).putString("day",LocalDate.now().toString()).apply();
        if(!reading){coach.render(calendar.summary());return;}
        if(recorder==null)button(body,"‹  返回雅思口语",SOFT,ACCENT,()->{reading=false;show(0);});
        title(calendar.summary(),"每日口语");
        if(recorder==null)languageBar();
        LinearLayout panel=box(body,false,CARD,21);
        label(panel,language==0?"中文朗读    /    练习稿":"ENGLISH    /    READ ALOUD",12,ACCENT,true);
        gap(panel,10);label(panel,lesson.optString("title"),24,INK,true);gap(panel,12);
        TextView text=label(panel,lesson.optString("text"),19,INK,false);text.setLineSpacing(dp(7),1.1f);
        gap(panel,12);wave=new Wave();panel.addView(wave,-1,dp(34));gap(body,14);
        if(recorder==null){
            button(body,"●   开始录音",ACCENT,ON_ACCENT,this::record);
            gap(body,12);label(body,lesson.optString("tip"),14,MUTED,false);
            gap(body,13);button(body,"＋   AI 生成新练习",SOFT,ACCENT,()->show(1));
        }else{
            time=label(body,"00:00",21,INK,true);time.setGravity(Gravity.CENTER);
            gap(body,8);LinearLayout row=box(body,true,0,0);
            TextView toggle=button(row,"暂停",CARD,ACCENT,this::toggle);toggle.setTag("pause");
            button(row,"完成打卡",ACCENT,ON_ACCENT,()->finishRecording(true));
            gap(body,8);button(body,"放弃本次",PAPER,RED,()->finishRecording(false));
            gap(body,8);label(body,"最长 5 分钟。离开练习页将自动保存有效录音。",13,MUTED,false);
        }
    }
    class Wave extends View{
        Paint p=new Paint(1);int[] peaks=new int[44];
        Wave(){super(MainActivity.this);p.setStrokeCap(Paint.Cap.ROUND);}
        void add(int n){System.arraycopy(peaks,1,peaks,0,43);peaks[43]=n;invalidate();}
        protected void onDraw(Canvas c){
            float unit=getWidth()/44f,mid=getHeight()/2f;p.setStrokeWidth(unit*.45f);
            for(int i=0;i<44;i++){
                float h=recorder==null?(float)(.12+.74*Math.abs(Math.sin(i*.52)*Math.cos(i*.19))):Math.min(.89f,.06f+peaks[i]/21000f);
                p.setColor(i<32?ACCENT:WAVE);c.drawLine(unit*(i+.5f),mid*(1-h),unit*(i+.5f),mid*(1+h),p);
            }
        }
    }
    void libraryPage(){
        title("按主题生成  /  离线收藏","练习素材");languageBar();
        EditText topic=input(language==1?"例如：英文面试中的自我介绍":"例如：课堂发言",false);
        gap(body,9);
        button(body,busy?"正在生成…":"生成一篇"+(language==1?"英文":"中文")+"练习",ACCENT,ON_ACCENT,()->{
            if(busy)return;
            if(!prefs.contains("key")){note("请先在设置中填写 DeepSeek Key");show(3);return;}
            String t=topic.getText().toString().trim();
            generate(t.isEmpty()?"用自然的口语讲一个日常小故事":t);
        });
        gap(body,9);label(body,"生成会向 DeepSeek 发送主题和语言，按 API 用量计费。生成后自动保存在本机。",13,MUTED,false);
        for(JSONObject j:library){
            if(j.optInt("lang")!=language)continue;
            gap(body,11);
            LinearLayout card=box(body,false,CARD,16);
            label(card,j.optString("title")+"   ›",18,INK,true);
            gap(card,4);TextView preview=label(card,j.optString("text"),14,MUTED,false);
            preview.setMaxLines(2);preview.setEllipsize(TextUtils.TruncateAt.END);
            card.setOnClickListener(v->{lesson=j;show(0);});
        }
    }
    void generate(String topic){
        boolean wasReading=reading;int section=reading?0:coach.part; int lang=reading?language:1;String bucket=reading?"library":"ielts";String key=prefs.getString("key","");
        if(busy)return;
        final int amount=reading?1:coach.amount;
        final String assigned=calendar.selected.toString();
        busy=true;show(1);
        new Thread(()->{
            try{
                ArrayList<JSONObject> result=Generator.create(key,topic,lang,section,amount);
                JSONObject j=result.get(0);
                synchronized(MainActivity.class){
                    JSONArray saved=new JSONArray(prefs.getString(bucket,"[]"));JSONArray list=new JSONArray();for(JSONObject added:result)list.put(added.put("assigned",assigned));
                    for(int i=0;i<saved.length();i++)list.put(saved.get(i));
                    if(!prefs.edit().putString(bucket,list.toString()).commit())throw new IOException();
                }
                handler.post(()->{
                    busy=false;if(isDestroyed())return;
                    if(!wasReading){
                        coach.bank.addAll(result);coach.importsOnly=false;
                        if(page==1&&!reading&&coach.part==section&&assigned.equals(calendar.selected.toString())){coach.select(j);show(0);}
                        else note("已加入雅思题库");return;
                    }
                    library.add(0,j);
                    if(page==1&&reading&&language==lang){lesson=j;show(0);}else note("新练习已保存到素材页");
                });
            }catch(Exception e){
                String m=e.getMessage();
                String msg="HTTP 401".equals(m)?"密钥无效，请检查设置":"HTTP 402".equals(m)?"API 余额不足":
                    "HTTP 429".equals(m)?"请求频繁，请稍后再试":"生成失败，请检查网络、密钥或稍后再试";
                handler.post(()->{busy=false;if(!isDestroyed()){note(msg);if(page==1)show(1);}});
            }
        }).start();
    }
    void settings(){
        title("本机设置    /    0.3.1","设置");
        Palette.picker(this);
        feedback.keyBox();label(body,"生成练习  ·  DeepSeek",18,INK,true);gap(body,8);
        EditText key=input(prefs.contains("key")?"已加密保存，输入新密钥可替换":"输入个人 API Key",true);
        gap(body,9);LinearLayout row=box(body,true,0,0);
        button(row,"保存密钥",ACCENT,ON_ACCENT,()->{
            String k=key.getText().toString().trim();
            if(!k.matches("[A-Za-z0-9._-]{16,}")){note("密钥格式不正确");return;}
            try{prefs.edit().putString("key",Generator.seal(k)).apply();note("密钥已保存");show(1);}
            catch(Exception e){note("设备加密失败，未保存");}
        });
        button(row,"清除密钥",CARD,RED,()->{prefs.edit().remove("key").apply();show(3);});
        gap(body,12);label(body,"两枚密钥均使用 Android Keystore 加密保存。出题时只向 DeepSeek 发送主题和练习要求。",14,MUTED,false);
        gap(body,24);label(body,"在线版网址",18,INK,true);gap(body,9);
        EditText url=input("https://",false);url.setText(prefs.getString("url",""));
        gap(body,9);button(body,"保存并在浏览器打开",SOFT,ACCENT,()->{
            Uri u=Uri.parse(url.getText().toString().trim());
            if(!"https".equals(u.getScheme())||TextUtils.isEmpty(u.getHost())||u.getUserInfo()!=null){note("请输入完整的 HTTPS 地址");return;}
            prefs.edit().putString("url",u.toString()).apply();
            try{startActivity(new Intent(Intent.ACTION_VIEW,u).addCategory(Intent.CATEGORY_BROWSABLE));}
            catch(ActivityNotFoundException ex){note("网址已保存，请安装浏览器");}
        });
        gap(body,12);label(body,"网址可选。在线版单独登录，与本地练习、录音和密钥互相独立。卸载应用会清除本地数据。",14,MUTED,false);
    }
    long duration(){return elapsed+(paused?0:SystemClock.elapsedRealtime()-start);}
    String clock(long ms){return String.format(Locale.US,"%02d:%02d",ms/60000,ms/1000%60);}
    Runnable tick=new Runnable(){
        public void run(){
            if(recorder==null)return;
            long ms=duration();time.setText((paused?"已暂停    ":"录音中    ")+clock(ms));
            if(!reading)time.setText("剩余    "+clock(Math.max(0,coach.limit()*1000L-ms+999)));
            if(ms>=(reading?300000:coach.limit()*1000)){finishRecording(true);return;}
            try{if(!paused)wave.add(recorder.getMaxAmplitude());}catch(RuntimeException ignored){}
            handler.postDelayed(this,90);
        }
    };
    void record(){
        if(checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},1);return;
        }
        if(recorder!=null)return;
        try{
            calendar.refresh();recordingDay=calendar.selected.toString();stamp=String.valueOf(System.currentTimeMillis());
            temp=new File(getFilesDir(),stamp+".part");
            recorder=new MediaRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);recorder.setAudioEncodingBitRate(96000);
            recorder.setAudioSamplingRate(44100);recorder.setOutputFile(temp.getPath());
            recorder.prepare();recorder.start();start=SystemClock.elapsedRealtime();elapsed=0;paused=false;
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            show(0);tick.run();
        }catch(Exception e){if(recorder!=null)recorder.release();recorder=null;temp.delete();note("无法录音，请检查麦克风及占用情况");}
    }
    public void onRequestPermissionsResult(int code,String[] p,int[] r){
        super.onRequestPermissionsResult(code,p,r);
        if(code==1&&r.length>0&&r[0]==0)record();else {note("允许麦克风权限后即可录音");show(0);}
    }
    void toggle(){
        try{
            if(paused){recorder.resume();start=SystemClock.elapsedRealtime();}
            else{recorder.pause();elapsed=duration();}
            paused=!paused;((TextView)body.findViewWithTag("pause")).setText(paused?"继续":"暂停");
        }catch(Exception e){finishRecording(true);}
    }
    void finishRecording(boolean save){
        if(recorder==null)return;
        handler.removeCallbacks(tick);getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        long ms=duration();boolean ok=false;
        try{recorder.stop();ok=true;}catch(RuntimeException ignored){}finally{recorder.release();recorder=null;}
        File target=new File(getFilesDir(),stamp+".m4a");
        if(save&&ok&&ms>=1000&&temp.length()>0&&temp.renameTo(target)){
            prefs.edit().putString(stamp,reading?lesson.optString("title"):coach.question()).putString(stamp+"day",recordingDay).putLong(stamp+"ms",ms).apply();
            if(!reading){
                String k="count:"+coach.question();
                prefs.edit().putInt(k,prefs.getInt(k,0)+1).putString(stamp+"q",coach.question()).apply();
                coach.review(stamp);return;
            }
            note("已打卡，录音保存在本机");show(2);
        }else{
            temp.delete();if(save)note(ms<1000?"请至少朗读 1 秒":"录音未保存，请检查存储空间和麦克风");show(0);
        }
    }
    String id(File f){return f.getName().split("[.]")[0];}
    LocalDateTime date(File f){return LocalDateTime.ofInstant(Instant.ofEpochMilli(Long.parseLong(id(f))),ZoneId.systemDefault());}
    LocalDate day(File f){return LocalDate.parse(prefs.getString(id(f)+"day",date(f).toLocalDate().toString()));}
    File[] files(){
        File[] fs=getFilesDir().listFiles((dir,s)->s.matches("[0-9]{13}[.]m4a"));
        if(fs==null)return new File[0];Arrays.sort(fs,Collections.reverseOrder());return fs;
    }
    void extraActions(File f){
        String k=id(f);
        new AlertDialog.Builder(this).setTitle("管理录音").setItems(new String[]{"导出 M4A","删除录音及报告"},(dialog,index)->{
            if(index==0){
                prefs.edit().putString("exportId",k).apply();
                Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("audio/mp4").putExtra(Intent.EXTRA_TITLE,"Speaking-"+day(f)+"-"+k+".m4a");
                try{startActivityForResult(intent,46);}catch(Exception e){note("未找到文件管理器");}
                return;
            }
            if(feedback.pending(k)){note("请等待评分完成");return;}
            new AlertDialog.Builder(this).setTitle("删除本机录音和评分报告？")
                .setMessage("这次记录无法恢复，打卡统计会同步更新。").setNegativeButton("取消",null)
                .setPositiveButton("删除",(d,w)->{
                    stopPlayer();
                    if(f.delete()){
                        String key="count:"+prefs.getString(k+"q","");
                        prefs.edit().remove("score:"+k).remove(k).remove(k+"day").remove(k+"ms").remove(k+"q")
                            .putInt(key,Math.max(0,prefs.getInt(key,0)-1)).apply();
                    }else note("删除失败");
                    show(2);
                }).show();
        }).show();
    }
    void records(){
        File[] fs=files();int assessed=0;
        for(File f:fs)if(prefs.contains("score:"+id(f)))assessed++;
        title("录音 "+fs.length+" 条    /    已评分 "+assessed+" 条","练习记录");
        if(fs.length==0){label(body,"完成一次雅思作答，就能回听录音并获取四项评分。",16,MUTED,false);gap(body,15);button(body,"去练习",ACCENT,ON_ACCENT,()->show(0));}
        for(File f:fs){
            String k=id(f);LinearLayout card=box(body,false,CARD,17);
            String q=prefs.getString(k+"q","");
            JSONObject item=null;
            if(!q.isEmpty())for(JSONObject candidate:coach.bank)if(q.equals(candidate.optString("title"))){item=candidate;break;}
            final JSONObject task=item;
            String tag=item==null?"朗读":"PART "+item.optInt("part");
            label(card,tag+"     /     "+date(f).format(DateTimeFormatter.ofPattern("MM.dd   HH:mm"))+"    ·    "+clock(prefs.getLong(k+"ms",0)),13,MUTED,true);
            if(!day(f).equals(date(f).toLocalDate()))label(card,"补练日期  "+day(f),13,ACCENT,true);
            gap(card,7);label(card,prefs.getString(k,"朗读练习"),19,INK,true);
            if(item!=null)feedback.action(card,f,item);
            gap(card,9);
            LinearLayout row=box(card,true,0,0);
            TextView play=button(row,"回听",SOFT,ACCENT,()->{});
            play.setOnClickListener(v->play(f,play));
            if(task!=null){
                button(row,"重练",PAPER,ACCENT,()->{coach.select(task);reading=false;show(0);});
                button(row,"参考",PAPER,ACCENT,()->{coach.select(task);coach.answer();});
            }
            button(row,"更多",PAPER,MUTED,()->extraActions(f));
            gap(body,14);
        }
        if(fs.length>0)label(body,"录音保存在本机。「更多」可导出或删除。只有确认评分后才会发送对应录音。",13,MUTED,false);
    }
    void play(File f,TextView btn){
        boolean same=btn==playButton;stopPlayer();if(same)return;
        try{
            player=new MediaPlayer();player.setDataSource(f.getPath());player.prepare();
            player.setOnCompletionListener(p->stopPlayer());player.start();playButton=btn;btn.setText("停止");
        }catch(Exception e){stopPlayer();note("录音无法播放");}
    }
    void stopPlayer(){
        if(player!=null){player.release();player=null;}
        if(playButton!=null)playButton.setText("回听");playButton=null;
    }
    protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==46&&result==RESULT_OK&&data!=null&&data.getData()!=null){
            File source=new File(getFilesDir(),prefs.getString("exportId","")+".m4a");
            new Thread(()->{
                try(InputStream in=new FileInputStream(source);OutputStream out=getContentResolver().openOutputStream(data.getData(),"wt")){
                    byte[] buf=new byte[16384];int n;
                    while((n=in.read(buf))!=-1)out.write(buf,0,n);
                    out.flush();
                }catch(Exception e){runOnUiThread(()->note("导出失败，请检查存储空间"));return;}
                runOnUiThread(()->note("录音已导出"));
            }).start();
        }
        if(request==45&&result==RESULT_OK&&data!=null&&data.getData()!=null)coach.importer.file(data.getData());
    }
    protected void onStop(){if(coach.preparing){coach.cancelPrep();show(0);}if(recorder!=null)finishRecording(true);stopPlayer();super.onStop();}
    public void onBackPressed(){
        if(recorder!=null)finishRecording(true);else if(coach.preparing){coach.cancelPrep();show(0);}else if(page==5)show(2);else if(page!=0)show(0);else if(reading){reading=false;show(0);}else super.onBackPressed();
    }
}
