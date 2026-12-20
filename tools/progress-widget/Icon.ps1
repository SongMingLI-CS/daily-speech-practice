function New-ProgressWidgetIcon {
 param([Parameter(Mandatory=$true)][string]$Path)
 Add-Type -AssemblyName System.Drawing
 $sizes=@(16,24,32,48,64,128,256)
 $file=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 $writer=[IO.BinaryWriter]::new($file)
 try {
   $writer.Write([UInt16]0)
   $writer.Write([UInt16]1)
   $writer.Write([UInt16]$sizes.Count)
   $offset=6+16*$sizes.Count
   $blocks=[Collections.Generic.List[byte[]]]::new()
   foreach($size in $sizes){
     $canvas=[Drawing.Bitmap]::new($size,$size,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
     $g=[Drawing.Graphics]::FromImage($canvas)
     $brush=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(8,120,110))
     $pen=[Drawing.Pen]::new([Drawing.Color]::White,3.3)
     $shape=[Drawing.Drawing2D.GraphicsPath]::new()
     $ms=[IO.MemoryStream]::new()
     try{
       $g.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
       $g.ScaleTransform(($size/32.0),($size/32.0))
       $shape.AddArc(1,1,15,15,180,90)
       $shape.AddArc(16,1,15,15,270,90)
       $shape.AddArc(16,16,15,15,0,90)
       $shape.AddArc(1,16,15,15,90,90)
       $shape.CloseFigure()
       $g.FillPath($brush,$shape)
       $pen.StartCap=$pen.EndCap=[Drawing.Drawing2D.LineCap]::Round
       $g.DrawLine($pen,9,23,9,17)
       $g.DrawLine($pen,16,23,16,8)
       $g.DrawLine($pen,23,23,23,12)
       $canvas.Save($ms,[Drawing.Imaging.ImageFormat]::Png)
       $block=$ms.ToArray()
       $blocks.Add($block)
       $writer.Write([byte]($size%256));$writer.Write([byte]($size%256))
       $writer.Write([UInt16]0);$writer.Write([UInt16]1);$writer.Write([UInt16]32)
       $writer.Write([int]$block.Length);$writer.Write([int]$offset)
       $offset+=$block.Length
     }finally{
       $ms.Dispose();$brush.Dispose();$pen.Dispose();$shape.Dispose();$g.Dispose();$canvas.Dispose()
     }
   }
   foreach($block in $blocks){$writer.Write($block)}
 }finally{$writer.Dispose();$file.Dispose()}
}
