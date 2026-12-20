using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Globalization;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Media.Effects;
using System.Windows.Threading;
using Shapes=System.Windows.Shapes;

[assembly: System.Reflection.AssemblyTitle("项目进度")]
[assembly: System.Reflection.AssemblyDescription("本机项目检查清单")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace ProjectMeter {
    public sealed class MeterWindow:Window {
        readonly Reader reader;
        readonly string home;
        readonly bool preview;
        readonly DispatcherTimer timer=new DispatcherTimer();
        readonly StackPanel body=new StackPanel();
        readonly ScrollViewer scroller=new ScrollViewer();
        readonly TextBlock stamp;
        readonly TextBlock badge;
        readonly Border led;
        readonly Button pin;
        readonly Button shrink;
        readonly Border footer;
        readonly Border switcher;
        readonly Button delivery,future;
        bool nextScope;
        List<Project> VisibleProjects {get{return nextScope && board.upcoming.Count>0?board.upcoming:board.projects;}}
        readonly string[] colors={"#08786E","#5156AE","#96611B","#395E9F"};
        Board board;
        string signature="";
        string expanded;
        bool compact,ready,sampling,queued;
        const string Ink="#16293B",Muted="#55697B",Line="#E1E8EB",Teal="#08786E",Paper="#FFFFFF",Warn="#A14527";
        static SolidColorBrush Paint(string value) {
            var b=new SolidColorBrush((Color)ColorConverter.ConvertFromString(value)); b.Freeze();return b;
        }
        static TextBlock Label(string value,double size,string color,bool bold=false) {
            return new TextBlock {Text=value,FontSize=size,FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal,
                Foreground=Paint(color),VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};
        }
        static Border Box(UIElement child,string background,double radius,Thickness padding) {
            return new Border { Child=child, Background=Paint(background),CornerRadius=new CornerRadius(radius), Padding=padding };
        }
        static StackPanel Row() {return new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};}
        static void Add(Grid grid,UIElement elm,int column) {Grid.SetColumn(elm,column);grid.Children.Add(elm);}
        static Grid Columns(params double[] widths) {
            var g=new Grid();
            foreach(double n in widths) g.ColumnDefinitions.Add(new ColumnDefinition { Width=n<0?GridLength.Auto:n==0?new GridLength(1,GridUnitType.Star):new GridLength(n)});
            return g;
        }
        static Shapes.Path Mark(string path,string color,double width=1.7) {
            return new Shapes.Path {Data=Geometry.Parse(path),Stroke=Paint(color),StrokeThickness=width,
                StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round,
                VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Center};
        }
        static Border Dot(string color,double size) {
            return new Border{Background=Paint(color),CornerRadius=new CornerRadius(size/2),Width=size,Height=size,
                HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};
        }
        static ControlTemplate FlatTemplate() {
            var template=new ControlTemplate(typeof(Button));
            var wrap=new FrameworkElementFactory(typeof(Border));
            wrap.Name="over";
            wrap.SetValue(Border.CornerRadiusProperty,new CornerRadius(8));
            wrap.SetValue(Border.BackgroundProperty,new TemplateBindingExtension(Control.BackgroundProperty));
            var content=new FrameworkElementFactory(typeof(ContentPresenter));
            content.SetValue(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Center);
            wrap.AppendChild(content);
            template.VisualTree=wrap;
            var hover=new Trigger{Property=UIElement.IsMouseOverProperty,Value=true};
            hover.Setters.Add(new Setter(Border.BackgroundProperty,Paint("#EAF2F5"),"over"));template.Triggers.Add(hover);
            var focus=new Trigger{Property=UIElement.IsKeyboardFocusedProperty,Value=true};
            focus.Setters.Add(new Setter(Border.BackgroundProperty,Paint("#E2EFF6"),"over"));template.Triggers.Add(focus);
            var click=new Trigger{Property=ButtonBase.IsPressedProperty,Value=true};
            click.Setters.Add(new Setter(Border.BackgroundProperty,Paint("#DDE9ED"),"over"));template.Triggers.Add(click);
            template.Seal();
            return template;
        }
        readonly ControlTemplate flat=FlatTemplate();
        Button ActionButton(UIElement item,string name,Action action) {
            var b=new Button {Content=item,Template=flat,Cursor=Cursors.Hand,ToolTip=name,
                HorizontalContentAlignment=HorizontalAlignment.Stretch,VerticalContentAlignment=VerticalAlignment.Center,
                Background=Brushes.Transparent,BorderThickness=new Thickness(0)};
            AutomationProperties.SetName(b,name);
            b.Click+=delegate{action();};
            return b;
        }
        Button Tool(string path,string caption,Action action) {
            var center=Box(Mark(path,Muted,1.55),"#00FFFFFF",0,new Thickness(0));
            center.HorizontalAlignment=HorizontalAlignment.Center;
            var b=ActionButton(center,caption,action);
            b.Width=30;b.Height=30;b.Margin=new Thickness(1,0,1,0);
            return b;
        }
        static void UpdateTool(Button b,string name,bool enabled) {
            b.ToolTip=name;AutomationProperties.SetName(b,name);
            b.Background=enabled?Paint("#D8F2ED"):Brushes.Transparent;
            ((Shapes.Path)((Border)b.Content).Child).Stroke=Paint(enabled?Teal:Muted);
        }
        public MeterWindow(string path,bool render) {
            home=path;preview=render;reader=new Reader(home);
            WindowStyle=WindowStyle.None; AllowsTransparency=true;Background=Brushes.Transparent;
            ResizeMode=ResizeMode.NoResize;Width=390;SizeToContent=SizeToContent.Height;
            Title="项目进度";ShowActivated=false;ShowInTaskbar=!render;
            FontFamily=new FontFamily("Microsoft YaHei UI, Microsoft YaHei, Segoe UI");FontSize=13;
            TextOptions.SetTextFormattingMode(this,TextFormattingMode.Display);
            SnapsToDevicePixels=true;UseLayoutRounding=true;
            var stack=new StackPanel();
            var shell=Box(stack,Paper,16,new Thickness(0));
            shell.Margin=new Thickness(12);
            shell.BorderBrush=Paint("#CBD7DE");shell.BorderThickness=new Thickness(1);
            shell.Effect=new DropShadowEffect{BlurRadius=15,ShadowDepth=3,Direction=270,Color=(Color)ColorConverter.ConvertFromString("#304355"),Opacity=0.16};
            Content=shell;
            var cap=Columns(-1,0,-1);
            cap.Background=Brushes.Transparent;cap.Margin=new Thickness(17,12,10,9);
            var icon=Box(Mark("M0,10 L0,6 M5,10 L5,0 M10,10 L10,3",Paper,2.3),Teal,8,new Thickness(0));
            icon.Width=28;icon.Height=28;icon.Margin=new Thickness(0,0,10,0);
            Add(cap,icon,0);
            var head=Row();head.Children.Add(Label("项目进度",16,Ink,true));
            badge=Label("",11,Muted,true);badge.Margin=new Thickness(7,1,0,0);head.Children.Add(badge);
            Add(cap,head,1);
            var controls=Row();
            pin=Tool("M3,1 L11,1 M4,1 L4,6 L1,9 L13,9 L10,6 L10,1 M7,9 L7,14","窗口置顶",TogglePin);
            shrink=Tool("M2,0 L7,4 L12,0 M2,13 L7,9 L12,13","切换精简模式",ToggleCompact);
            controls.Children.Add(pin);controls.Children.Add(shrink);
            controls.Children.Add(Tool("M1,8 L13,8","最小化",delegate{WindowState=WindowState.Minimized;}));
            controls.Children.Add(Tool("M2,2 L12,12 M12,2 L2,12","退出控件",delegate{Close();}));
            Add(cap,controls,2);
            cap.MouseLeftButtonDown+=delegate(object sender,MouseButtonEventArgs e){
                if(controls.IsMouseOver || e.ButtonState!=MouseButtonState.Pressed) return;
                if(e.ClickCount==2) {ToggleCompact();return;}
                try{DragMove();Fit();Remember();}catch(InvalidOperationException){}
            };
            stack.Children.Add(cap);
            var tabs=Columns(0,0);
            delivery=TabButton("本轮交付",false);future=TabButton("后续验收",true);
            Add(tabs,delivery,0);Add(tabs,future,1);
            switcher=Box(tabs,"#EBF1F4",10,new Thickness(3));
            switcher.Margin=new Thickness(16,2,16,5);switcher.Visibility=Visibility.Collapsed;
            stack.Children.Add(switcher);
            scroller.Content=body;scroller.HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled;
            scroller.VerticalScrollBarVisibility=ScrollBarVisibility.Auto;
            scroller.MaxHeight=Math.Max(100,Math.Min(570,SystemParameters.WorkArea.Height-192));
            scroller.Margin=new Thickness(8,0,8,4);stack.Children.Add(scroller);
            var bottom=Columns(-1,0,-1);
            led=Dot(Teal,7);led.Margin=new Thickness(0,0,7,0);
            stamp=Label("正在读取本机清单",12,Muted);
            Add(bottom,led,0);Add(bottom,stamp,1);
            var manual=Row();manual.Margin=new Thickness(7,3,7,3);
            manual.Children.Add(Mark("M11,5 A5,5 0 1 0 11,9 M11,1 L11,5 L7,5",Muted,1.45));
            var txt=Label("刷新",12,Muted);txt.Margin=new Thickness(6,0,0,0);manual.Children.Add(txt);
            Add(bottom,ActionButton(manual,"立即重新核对所有文件   F5",delegate{Reload(true);}),2);
            footer=Box(bottom,"#F4F8FA",15,new Thickness(18,7,9,7));
            footer.CornerRadius=new CornerRadius(0,0,15,15);footer.BorderBrush=Paint(Line);footer.BorderThickness=new Thickness(0,1,0,0);
            stack.Children.Add(footer);
            RestoreSettings();Tools();
            SourceInitialized+=delegate{ApplyIcon();};
            Loaded+=delegate{
                if(preview)return;
                ready=true;
                Reload(true);
                timer.Interval=TimeSpan.FromSeconds(2);
                timer.Tick+=delegate{Reload(false);};
                timer.Start();
            };
            SizeChanged+=delegate{if(ready)Dispatcher.BeginInvoke(new Action(Fit),DispatcherPriority.Loaded);};
            Closing+=delegate{timer.Stop();Remember();};
            KeyDown+=delegate(object s,KeyEventArgs e){
                if(e.Key==Key.F5){Reload(true);e.Handled=true;}
                else if(e.Key==Key.Escape && expanded!=null){expanded=null;Render();e.Handled=true;}
                else if(e.Key==Key.P && Keyboard.Modifiers==ModifierKeys.Control){TogglePin();e.Handled=true;}
                else if(e.Key==Key.M && Keyboard.Modifiers==ModifierKeys.Control){ToggleCompact();e.Handled=true;}
            };
        }
        void ApplyIcon() {
            var d=new DrawingGroup();
            using(var dc=d.Open()){
                dc.DrawRoundedRectangle(Paint(Teal),null,new Rect(0,0,32,32),8,8);
                var pen=new Pen(Brushes.White,3.3){StartLineCap=PenLineCap.Round,EndLineCap=PenLineCap.Round};
                dc.DrawLine(pen,new Point(9,23),new Point(9,17));dc.DrawLine(pen,new Point(16,23),new Point(16,8));dc.DrawLine(pen,new Point(23,23),new Point(23,12));
            }
            Icon=new DrawingImage(d);
        }
        Button TabButton(string title,bool next){
            var label=Label(title,12,Muted,true);label.HorizontalAlignment=HorizontalAlignment.Center;
            var b=ActionButton(label,title,delegate{
                if(nextScope==next)return;
                nextScope=next;expanded=null;scroller.ScrollToHome();Tools();Render();Reload(false);Remember();
            });
            b.Height=27;AutomationProperties.SetAutomationId(b,next?"later":"current");return b;
        }
        static void SelectTab(Button tab,bool on){
            tab.Background=on?Brushes.White:Brushes.Transparent;
            ((TextBlock)tab.Content).Foreground=Paint(on?Teal:Muted);
            AutomationProperties.SetItemStatus(tab,on?"已选":"未选");
        }
        void Tools(){
            bool show=board!=null && board.upcoming.Count>0;
            if(board!=null && !show)nextScope=false;
            switcher.Visibility=show&&!compact?Visibility.Visible:Visibility.Collapsed;
            SelectTab(delivery,!nextScope);SelectTab(future,nextScope);
            UpdateTool(pin,Topmost?"取消置顶   Ctrl+P":"窗口置顶   Ctrl+P",Topmost);
            UpdateTool(shrink,compact?"显示详细进度   Ctrl+M":"精简模式   Ctrl+M",compact);
            footer.Visibility=compact && board!=null?Visibility.Collapsed:Visibility.Visible;
        }
        void TogglePin(){Topmost=!Topmost;Tools();Remember();}
        void ToggleCompact(){compact=!compact;expanded=null;Tools();Render();Remember();}
        void Fit() {
            if(preview||WindowState!=WindowState.Normal||ActualHeight==0)return;
            var area=System.Windows.Forms.Screen.FromHandle(new WindowInteropHelper(this).Handle).WorkingArea;
            var source=PresentationSource.FromVisual(this);if(source==null)return;
            var pt=PointToScreen(new Point(0,0));
            var transform=source.CompositionTarget.TransformToDevice;
            double x=transform.M11,y=transform.M22;
            scroller.MaxHeight=Math.Max(100,Math.Min(570,area.Height/y-192));
            double dx=Math.Max(area.Left,Math.Min(pt.X,area.Right-ActualWidth*x))-pt.X;
            double dy=Math.Max(area.Top,Math.Min(pt.Y,area.Bottom-ActualHeight*y))-pt.Y;
            if(Math.Abs(dx)>=1) Left+=dx/x;
            if(Math.Abs(dy)>=1) Top+=dy/y;
        }
        void RestoreSettings() {
            var area=SystemParameters.WorkArea;Left=Math.Max(area.Left,area.Right-Width-12);Top=area.Top+32;
            if(preview)return;
            try{
                var p=Reader.ReadText(Reader.SafePath(home,"窗口.ini"),256).Trim().Split('|');
                if(p.Length!=4 && p.Length!=5)return;
                double x=Double.Parse(p[0],CultureInfo.InvariantCulture),y=Double.Parse(p[1],CultureInfo.InvariantCulture);
                if(Math.Abs(x)<100000 && Math.Abs(y)<100000){Left=x;Top=y;}
                Topmost=p[2]=="1";compact=p[3]=="1";nextScope=p.Length==5 && p[4]=="1";
            }catch(IOException){}catch(FormatException){}catch(OverflowException){}catch(UnauthorizedAccessException){}
        }
        void Remember() {
            if(preview||!ready||WindowState!=WindowState.Normal)return;
            try{
                var fmt=CultureInfo.InvariantCulture;
                File.WriteAllText(Reader.SafePath(home,"窗口.ini"),Left.ToString("F1",fmt)+"|"+Top.ToString("F1",fmt)+"|"+(Topmost?"1":"0")+"|"+(compact?"1":"0")+"|"+(nextScope?"1":"0"),new UTF8Encoding(false));
            }catch(IOException){}catch(UnauthorizedAccessException){}catch(FormatException){}
        }
        static string StateText(string s){
            switch(s){case "running":return "进行中";case "done":return "已完成";case "failed":return "需复核";case "missing":return "缺证据";default:return "待完成";}
        }
        static string StateColor(string s,string accent){
            return s=="missing"||s=="failed"?Warn:s=="pending"?Muted:accent;
        }
        FrameworkElement Meter(Project p,string accent){
            var grid=Columns(0,-1,-1);
            var text=Label(p.name,compact?13:14.5,Ink,true);
            Add(grid,text,0);
            var ratio=Label(p.Percent.ToString()+"%",compact?15:21,accent,true);
            ratio.FontFamily=new FontFamily("Segoe UI");ratio.Margin=new Thickness(6,0,0,0);
            Add(grid,ratio,1);
            bool open=p.id==expanded;
            var arrow=Mark(open?"M1,7 L6,2 L11,7":"M1,2 L6,7 L11,2",Muted,1.5);
            arrow.Margin=new Thickness(10,0,2,0);Add(grid,arrow,2);
            var main=new StackPanel{Margin=new Thickness(10,compact?5:9,10,compact?7:11)};
            main.Children.Add(grid);
            var line=Columns(0,-1);
            var scope=Label(p.scope,compact?11:12,Muted);
            Add(line,scope,0);
            var fraction=Label(p.Count+" / "+p.checks.Count+" 项",12,Muted);
            fraction.Margin=new Thickness(7,0,0,0);Add(line,fraction,1);
            line.Margin=new Thickness(0,compact?1:2,0,compact?6:9);
            main.Children.Add(line);
            var track=new Grid{Height=compact?4:6};
            track.Children.Add(Box(null,"#E6ECEF",4,new Thickness(0)));
            var fill=Box(null,accent,4,new Thickness(0));
            fill.HorizontalAlignment=HorizontalAlignment.Left;
            fill.Width=0;
            track.SizeChanged+=delegate{fill.Width=track.ActualWidth*p.Count/p.checks.Count;};
            track.Children.Add(fill);main.Children.Add(track);
            if(!compact || p.State=="failed" || p.State=="missing"){
                string color=StateColor(p.State,accent);
                var info=Columns(-1,0);info.Margin=new Thickness(0,9,0,0);
                var state=Label(StateText(p.State),12,color,true);state.Margin=new Thickness(0,0,9,0);Add(info,state,0);
                var hint=Label(p.Next,12,Muted);hint.ToolTip=p.Next;Add(info,hint,1);
                main.Children.Add(info);
            }
            var button=ActionButton(main,p.name+" · "+(open?"收起":"展开")+"明细 · "+p.scope+" · "+p.Count+"/"+p.checks.Count+" 项",delegate{
                compact=false;expanded=open?null:p.id;Tools();Render();Remember();
                Dispatcher.BeginInvoke(new Action(delegate{
                    if(expanded==p.id) {
                        var owner=body.Children.OfType<FrameworkElement>().FirstOrDefault(b=>b.Tag as string==p.id);
                        if(owner!=null)scroller.ScrollToVerticalOffset(owner.TranslatePoint(new Point(0,0),body).Y);
                    }
                }),DispatcherPriority.Loaded);
            });
            AutomationProperties.SetAutomationId(button,"project-"+p.id);
            return button;
        }
        FrameworkElement Detail(Project p,string accent){
            var container=new StackPanel();
            var header=Columns(0,-1);
            var info=Label("已通过 "+p.Count+" 项，共 "+p.checks.Count+" 项",12.5,Ink,true);
            Add(header,info,0);
            var openText=Label("打开目录  ↗",12,accent,true);openText.Margin=new Thickness(5,3,5,3);
            Add(header,ActionButton(openText,"在资源管理器打开该项目的交付文件夹",delegate{
                try{
                    string path=reader.Folder(p);
                    if(!Directory.Exists(path))throw new DirectoryNotFoundException();
                    Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"),"\""+path+"\""){UseShellExecute=false});
                }catch(Exception){MessageBox.Show(this,"交付目录不可用，请核对本地清单。","项目进度",MessageBoxButton.OK,MessageBoxImage.Information);}
            }),1);
            container.Children.Add(header);
            var explainer=Label(p.note,11.5,Muted);explainer.TextWrapping=TextWrapping.Wrap;explainer.Margin=new Thickness(0,2,0,7);
            container.Children.Add(explainer);
            foreach(var step in p.checks){
                var row=Columns(16,0,-1);
                row.Margin=new Thickness(0,4,0,4);
                var color=StateColor(step.Result,accent);
                if(step.Result=="done") Add(row,Mark("M0,5 L3,8 L10,0",accent,2),0);
                else if(step.Result=="running")Add(row,Dot(accent,7),0);
                else if(step.Result=="pending")Add(row,new Shapes.Ellipse{Width=9,Height=9,StrokeThickness=1.5,Stroke=Paint("#99AAB8")},0);
                else Add(row,Label(" !",13,Warn,true),0);
                var name=Label(step.title,12,Ink);name.Margin=new Thickness(6,0,8,0);name.TextWrapping=TextWrapping.Wrap;
                Add(row,name,1);
                var state=Label(StateText(step.Result),11,color);Add(row,state,2);
                row.ToolTip=step.Reason;AutomationProperties.SetHelpText(row,step.Reason);
                container.Children.Add(row);
            }
            var tip=Label("每项等权计入，悬停可查看依据",11,Muted);
            tip.Margin=new Thickness(0,8,0,1);container.Children.Add(tip);
            var box=Box(container,"#F3F7F9",10,new Thickness(10,10,10,10));box.Margin=new Thickness(7,1,7,9);
            return box;
        }
        void Render(){
            body.Children.Clear();
            if(board==null) {
                badge.Text="";
                var hint=Label("未能读取进度清单。检查文件后会自动重试。",12.5,Warn);
                hint.TextWrapping=TextWrapping.Wrap;hint.Margin=new Thickness(12,12,12,18);body.Children.Add(hint);
                return;
            }
            badge.Text=compact && board.upcoming.Count>0 ? (nextScope?"后续验收":"本轮交付") : VisibleProjects.Count.ToString()+" 个项目";
            badge.ToolTip=board.title??Title;
            int index=0;
            foreach(var p in VisibleProjects) {
                if(index>0)body.Children.Add(new Border{Height=1,Background=Paint(Line),Margin=new Thickness(10,4,10,4)});
                string accent=p.accent=="indigo"?colors[1]:p.accent=="teal"?colors[0]:colors[index%colors.Length];
                var group=new StackPanel{Tag=p.id};group.Children.Add(Meter(p,accent));
                if(expanded==p.id && !compact)group.Children.Add(Detail(p,accent));
                body.Children.Add(group);
                index++;
            }
        }
        void Update(Board next,string key) {
            bool changed=signature!=key || board==null;
            board=next;signature=key;
            if(changed)Title=next==null||next.title==null?"项目进度":"项目进度 - "+next.title;
            if(next==null){
                led.Background=Paint(Warn);stamp.Text="清单不可用 · 自动重试中";
            }else{
                if(next.upcoming.Count==0)nextScope=false;
                bool alert=VisibleProjects.Any(p=>p.State=="failed"||p.State=="missing");
                led.Background=Paint(alert?Warn:Teal);
                stamp.Text=(alert?"需复核":"本机检查")+"  "+DateTime.Now.ToString("HH:mm:ss")+"   ·   每 2 秒";
            }
            if(changed){Tools();Render();}
        }
        void Reload(bool force){
            if(sampling){queued=queued||force;return;}
            sampling=true;
            ThreadPool.QueueUserWorkItem(delegate{
                Board result=null;
                string key="";
                try{result=reader.Load(force);key=Reader.Signature(result);}catch(Exception){result=null;}
                if(!Dispatcher.HasShutdownStarted)Dispatcher.BeginInvoke(new Action(delegate{
                    sampling=false;Update(result,key);
                    if(queued){queued=false;Reload(true);}
                }));
            });
        }
        public void Capture(string destination){
            var b=reader.Load(true);Update(b,Reader.Signature(b));
            var report=new List<string>();
            foreach(var p in b.projects.Concat(b.upcoming))report.Add(p.id+" "+p.Count+"/"+p.checks.Count+" "+p.Percent+"% "+p.State);
            File.WriteAllLines(Path.Combine(destination,"summary.txt"),report.ToArray());
            foreach(string layout in new[]{"normal","expanded","compact","review","next"}){
                nextScope=layout=="next";
                expanded=layout=="expanded"?b.projects.First().id:layout=="review"?b.projects.Last().id:null;
                compact=layout=="compact";Tools();Render();
                var root=(FrameworkElement)Content;
                root.Measure(new Size(Width,Double.PositiveInfinity));root.Arrange(new Rect(new Point(),new Size(Width,root.DesiredSize.Height)));root.UpdateLayout();
                int h=(int)Math.Ceiling(root.DesiredSize.Height);
                if(h<100 || h>1200)throw new InvalidDataException();
                var image=new RenderTargetBitmap((int)Width,h,96,96,PixelFormats.Pbgra32);
                image.Render(root);
                var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(image));
                using(var f=File.Create(Path.Combine(destination,layout+".png")))png.Save(f);
            }
        }
    }

    public static class Entry {
        [STAThread] public static int Main(string[] args) {
            string root=AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            try{
                if(args.Length==2 && args[0]=="--preview"){
                    var saved=Directory.CreateDirectory(args[1]).FullName;
                    new MeterWindow(root,true).Capture(saved);return 0;
                }
                if(args.Length==1 && args[0]=="--check") {
                    new Reader(root).Load(true);return 0;
                }
                if(args.Length!=0)return 2;
                string id="Local\\ProjectMeter."+Reader.Digest(Encoding.UTF8.GetBytes(root.ToUpperInvariant())).Substring(0,24);
                bool created;
                using(var mutex=new Mutex(true,id,out created))
                using(var wake=new EventWaitHandle(false,EventResetMode.AutoReset,id+".wake")){
                    if(!created){wake.Set();return 0;}
                    var app=new Application();
                    var window=new MeterWindow(root,false);
                    var notify=ThreadPool.RegisterWaitForSingleObject(wake,delegate{
                        if(!window.Dispatcher.HasShutdownStarted) window.Dispatcher.BeginInvoke(new Action(delegate{
                            window.WindowState=WindowState.Normal;window.Show();window.Activate();
                        }));
                    },null,Timeout.Infinite,false);
                    try{return app.Run(window);}
                    finally{notify.Unregister(null);mutex.ReleaseMutex();}
                }
            }catch(Exception e){
                if(args.Length==0)MessageBox.Show("无法打开项目进度，请检查控件目录是否完整。","项目进度",MessageBoxButton.OK,MessageBoxImage.Warning);
                if(args.Length==2 && args[0]=="--preview" && Directory.Exists(args[1]))
                    File.WriteAllText(Path.Combine(args[1],"preview-error.txt"),e.GetType().Name+"\n"+e.StackTrace);
                return 1;
            }
        }
    }
}
