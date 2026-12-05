# Keep the JavaScript bridge (saving, sharing, offline ML Kit) from being renamed or removed.
-keepattributes *Annotation*
-keep class com.toolpage.app.MainActivity$Bridge { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.google.mlkit.** { *; }
-keep class org.opencv.** { *; }
-keep class com.canhub.cropper.** { *; }
-dontwarn org.opencv.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-renamesourcefileattribute SourceFile
-keepattributes SourceFile,LineNumberTable
