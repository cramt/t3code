package expo.modules.t3managedconfig

import android.content.Context
import android.content.RestrictionsManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The app's managed configuration (what an MDM, or root writing the system's
 * restrictions file, sets for it). Read fresh on every call: Android keeps it
 * on disk, not in the process.
 */
class T3ManagedConfigModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3ManagedConfig")
    Function("getString") { key: String ->
      val context = appContext.reactContext ?: return@Function null
      val restrictions = context.getSystemService(
        Context.RESTRICTIONS_SERVICE
      ) as RestrictionsManager
      restrictions.applicationRestrictions.getString(key)
    }
  }
}
