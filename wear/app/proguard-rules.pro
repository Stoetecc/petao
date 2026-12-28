# Keep Kotlinx Serialization models & generated serializers
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt

-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class app.petao.wear.model.**$$serializer { *; }
-keepclassmembers class app.petao.wear.model.** {
    *** Companion;
}
-keepclasseswithmembers class app.petao.wear.model.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep class app.petao.wear.model.** { *; }

# Keep Android components
-keep class app.petao.wear.MainActivity { *; }
-keep class app.petao.wear.ongoing.LiveWorkoutOngoingService { *; }

# OkHttp / Kotlin coroutines safety
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
