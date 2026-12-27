package cn.daily.speech;

import static cn.daily.speech.Palette.*;

import static cn.daily.speech.MainActivity.*;
import android.graphics.*;
import android.graphics.drawable.*;
import android.view.*;
import android.widget.*;

final class Components {
    static class Lines extends View {
        final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        final Path path=new Path();
        Lines(MainActivity a){super(a);paint.setStyle(Paint.Style.STROKE);}
        protected void onDraw(Canvas c){
            float w=getWidth(),h=getHeight();
            paint.setStrokeWidth(Math.max(1,w/420));
            for(int i=0;i<19;i++){
                double t=i/18.0;
                paint.setShader(new LinearGradient(0,0,w,0,new int[]{WAVE,ACCENT,WAVE,ACCENT},null,Shader.TileMode.CLAMP));
                paint.setAlpha(i==0?230:150-i*5);
                path.reset();
                for(int x=0;x<=w;x+=2){
                    double u=x/w;
                    double y=.49+.13*(t-.5)+Math.sin(u*11+1.2*t)*(.05+.36*Math.pow(Math.sin(u*4),2))*(1-.65*t)+.13*Math.sin(u*17-2*t);
                    if(x==0)path.moveTo(x,(float)(h*y));else path.lineTo(x,(float)(h*y));
                }
                c.drawPath(path,paint);
            }
        }
    }
    static class Glyph extends Drawable {
        final int type;final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        Glyph(int n,int color){type=n;p.setColor(color);p.setStrokeWidth(1.85f);p.setStyle(Paint.Style.STROKE);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);}
        public void draw(Canvas c){
            c.save();c.translate(getBounds().left,getBounds().top);c.scale(getBounds().width()/24f,getBounds().height()/24f);
            switch(type){
                case 0:
                    c.drawRoundRect(9,2,15,14,3,3,p);c.drawArc(5,4,19,18,0,180,false,p);c.drawLine(12,18,12,22,p);break;
                case 1:
                    c.drawRoundRect(4,3,20,21,2,2,p);c.drawLine(8,3,8,21,p);c.drawLine(11,8,16,8,p);c.drawLine(11,12,15,12,p);break;
                case 2:
                    for(int i=0;i<5;i++){float v=new float[]{3,6,9,5,2}[i];c.drawLine(4+i*4,12-v,4+i*4,12+v,p);}break;
                case 3:
                    for(int i=0;i<3;i++){
                        float y=5+7*i,x=i==1?15:8;
                        c.drawLine(3,y,x-2,y,p);c.drawCircle(x,y,2,p);c.drawLine(x+2,y,21,y,p);
                    }break;
                case 4:
                    c.drawRoundRect(3,5,21,21,3,3,p);c.drawLine(3,10,21,10,p);c.drawLine(8,3,8,7,p);c.drawLine(16,3,16,7,p);c.drawLine(8,15,11,15,p);break;
            }c.restore();
        }
        public void setAlpha(int a){p.setAlpha(a);}
        public void setColorFilter(ColorFilter f){p.setColorFilter(f);}
        public int getOpacity(){return PixelFormat.TRANSLUCENT;}
    }
    static void nav(MainActivity a,LinearLayout root){
        LinearLayout nav=a.box(root,true,CARD,5);nav.setBackgroundColor(CARD);
        String[] names={"练习",a.reading?"素材":"题库","记录","设置","日历"};
        for(int i:new int[]{0,1,2,4,3}){
            boolean on=i==(a.page==5?2:a.page);
            int color=on?ACCENT:MUTED;
            TextView t=a.button(nav,names[i],on?SOFT:CARD,color,()->a.show(i));
            t.setTextSize(12);t.setSelected(on);t.setPadding(0,a.dp(7),0,a.dp(6));
            Glyph icon=new Glyph(i,color);icon.setBounds(0,0,a.dp(22),a.dp(22));
            t.setCompoundDrawables(null,icon,null,null);t.setCompoundDrawablePadding(a.dp(2));
        }
    }
}
