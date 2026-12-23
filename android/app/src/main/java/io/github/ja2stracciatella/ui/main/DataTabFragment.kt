package io.github.ja2stracciatella.ui.main

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.text.format.Formatter
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import androidx.fragment.app.Fragment
import androidx.lifecycle.ViewModelProvider
import io.github.ja2stracciatella.ConfigurationModel
import io.github.ja2stracciatella.GameUiLanguage
import io.github.ja2stracciatella.R
import io.github.ja2stracciatella.ScopedSaveFiles
import io.github.ja2stracciatella.VanillaVersion
import io.github.ja2stracciatella.databinding.FragmentLauncherDataTabBinding


/**
 * A placeholder fragment containing a simple view.
 */
class DataTabFragment : Fragment() {
    private var _binding: FragmentLauncherDataTabBinding? = null
    private val binding get() = _binding!!

    private val chooseGame = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            result.data?.data?.let { configurationModel.importGame(requireContext(), it) }
        }
    }

    private val importSave = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) configurationModel.transferSave(requireContext(), uri)
    }
    private val exportSave = registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val name = configurationModel.exportSaveName
        configurationModel.exportSaveName = null
        if (uri != null && name != null) configurationModel.transferSave(requireContext(), uri, name)
    }

    private lateinit var configurationModel: ConfigurationModel
    private lateinit var versions: Array<VanillaVersion>

    override fun onCreate(savedInstanceState: Bundle?) {
        configurationModel = ViewModelProvider(requireActivity())[ConfigurationModel::class.java]
        versions = (VanillaVersion::values)()
        if (configurationModel.exportSaveName == null) {
            configurationModel.exportSaveName = savedInstanceState?.getString(EXPORT_SAVE_NAME)
        }

        super.onCreate(savedInstanceState)
    }

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentLauncherDataTabBinding.inflate(inflater, container, false)

        val spinnerLabels = versions.map { v: VanillaVersion -> v.getLabel(requireContext()) }
        val adapter: ArrayAdapter<String> =
            ArrayAdapter(this.requireContext(), R.layout.launcher_spinner_item, spinnerLabels)
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        binding.gameVersionSpinner.adapter = adapter

        configurationModel.vanillaGameDir.observe(viewLifecycleOwner) { path ->
            binding.gameDirValueText.setText(if (path != null) R.string.game_data_ready else R.string.game_dir_empty_text)
        }
        configurationModel.importBusy.observe(viewLifecycleOwner) { busy ->
            binding.gameDirChooseButton.isEnabled = !busy
            binding.cancelGameImport.visibility = if (busy) View.VISIBLE else View.GONE
            showImportStatus()
        }
        configurationModel.importBytes.observe(viewLifecycleOwner) { showImportStatus() }
        configurationModel.importError.observe(viewLifecycleOwner) { showImportStatus() }
        binding.cancelGameImport.setOnClickListener { configurationModel.cancelImport() }
        configurationModel.vanillaGameVersion.observe(
            viewLifecycleOwner
        ) { vanillaGameVersion ->
            val index = versions.indexOf(vanillaGameVersion)
            binding.gameVersionSpinner.setSelection(index)
        }
        binding.gameDirChooseButton.setOnClickListener {
            try {
                // Do not request write, broad media permission or persisted URI grants.
                chooseGame.launch(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                })
            } catch (_: ActivityNotFoundException) {
                configurationModel.importError.value = R.string.import_game_picker_unavailable
            }
        }
        binding.gameVersionSpinner.onItemSelectedListener =
            object : AdapterView.OnItemSelectedListener {
                override fun onItemSelected(
                    parent: AdapterView<*>?,
                    view: View?,
                    position: Int,
                    id: Long
                ) {
                    if (position >= 0 && position < versions.size) {
                        configurationModel.setVanillaGameVersion(versions[position])
                    }
                }

                override fun onNothingSelected(parent: AdapterView<*>?) {
                }
            }
        val uiLanguages = GameUiLanguage.entries
        val languageAdapter = ArrayAdapter(requireContext(), R.layout.launcher_spinner_item,
            uiLanguages.map { it.getLabel(requireContext()) })
        languageAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        binding.gameUiLanguageSpinner.adapter = languageAdapter
        // Match the restored selection before listening to the adapter's initial selection.
        binding.gameUiLanguageSpinner.setSelection(uiLanguages.indexOf(
            configurationModel.gameUiLanguage.value ?: GameUiLanguage.DEFAULT))
        configurationModel.gameUiLanguage.observe(viewLifecycleOwner) { language ->
            binding.gameUiLanguageSpinner.setSelection(uiLanguages.indexOf(language))
        }
        binding.gameUiLanguageSpinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (position in uiLanguages.indices && binding.gameUiLanguageSpinner.isEnabled &&
                    GameUiLanguage.supportsOverride(configurationModel.vanillaGameVersion.value ?: VanillaVersion.DEFAULT)) {
                    configurationModel.selectGameUiLanguage(requireContext(), uiLanguages[position])
                }
            }

            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }
        configurationModel.vanillaGameVersion.observe(viewLifecycleOwner) { refreshFileActions() }
        configurationModel.saveBusy.observe(viewLifecycleOwner) { refreshFileActions() }
        configurationModel.importBusy.observe(viewLifecycleOwner) { refreshFileActions() }
        configurationModel.saveMessage.observe(viewLifecycleOwner) { message ->
            binding.saveFileStatus.visibility = if (message == null) View.GONE else View.VISIBLE
            if (message != null) binding.saveFileStatus.setText(message)
        }
        configurationModel.legacySaveNotice.observe(viewLifecycleOwner) { legacy ->
            binding.legacySaveNotice.visibility = if (legacy) View.VISIBLE else View.GONE
        }
        binding.saveGameDirChooseButton.setOnClickListener {
            try {
                importSave.launch(arrayOf("*/*"))
            } catch (_: ActivityNotFoundException) {
                configurationModel.saveMessage.value = R.string.import_game_picker_unavailable
            }
        }
        binding.exportSaveButton.setOnClickListener {
            val names = ScopedSaveFiles(requireContext()).existing()
            if (names.isEmpty()) {
                configurationModel.saveMessage.value = R.string.scoped_save_none
            } else {
                AlertDialog.Builder(requireContext())
                    .setTitle(R.string.scoped_save_export)
                    .setItems(names.toTypedArray()) { _, which ->
                        val name = names[which]
                        configurationModel.exportSaveName = name
                        try {
                            exportSave.launch(name)
                        } catch (_: ActivityNotFoundException) {
                            configurationModel.exportSaveName = null
                            configurationModel.saveMessage.value = R.string.import_game_picker_unavailable
                        }
                    }.show()
            }
        }
        return binding.root
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(EXPORT_SAVE_NAME, configurationModel.exportSaveName)
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }

    private fun refreshFileActions() {
        val ui = _binding ?: return
        val enabled = configurationModel.importBusy.value != true && configurationModel.saveBusy.value != true
        ui.gameDirChooseButton.isEnabled = enabled
        ui.saveGameDirChooseButton.isEnabled = enabled
        ui.exportSaveButton.isEnabled = enabled
        val supportsOverride = GameUiLanguage.supportsOverride(
            configurationModel.vanillaGameVersion.value ?: VanillaVersion.DEFAULT)
        ui.gameUiLanguageSpinner.isEnabled = enabled && supportsOverride
        ui.gameUiLanguageUnsupported.visibility = if (supportsOverride) View.GONE else View.VISIBLE
    }

    private fun showImportStatus() {
        val ui = _binding ?: return
        val error = configurationModel.importError.value
        val busy = configurationModel.importBusy.value == true
        ui.gameImportStatus.visibility = if (busy || error != null) View.VISIBLE else View.GONE
        ui.gameImportStatus.text = when {
            busy -> getString(R.string.import_game_progress,
                Formatter.formatFileSize(requireContext(), configurationModel.importBytes.value ?: 0L))
            error != null -> getString(error)
            else -> ""
        }
    }

    companion object {
        private const val EXPORT_SAVE_NAME = "export_save_name"
        /**
         * The fragment argument representing the section number for this
         * fragment.
         */
        private const val ARG_SECTION_NUMBER = "section_number"

        /**
         * Returns a new instance of this fragment for the given section
         * number.
         */
        @JvmStatic
        fun newInstance(sectionNumber: Int): DataTabFragment {
            return DataTabFragment().apply {
                arguments = Bundle().apply {
                    putInt(ARG_SECTION_NUMBER, sectionNumber)
                }
            }
        }
    }
}
