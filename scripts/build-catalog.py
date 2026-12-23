import csv
import hashlib
import json
import re
import shutil
import struct
import zipfile
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path('/Users/qianzhang/Documents/guoguo-company/upper-moon-showcase')
IMG_DIR = ROOT / 'public' / 'images'
DL_DIR = ROOT / 'public' / 'downloads'
DATA_DIR = ROOT / 'public' / 'data'
IMG_DIR.mkdir(parents=True, exist_ok=True)
DL_DIR.mkdir(parents=True, exist_ok=True)
DATA_DIR.mkdir(parents=True, exist_ok=True)

def fmt_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f'{num_bytes / (1024 * 1024):.1f} MB'
    return f'{max(1, round(num_bytes / 1024))} KB'

def copy_img(src: str, dst_name: str, max_dim: int = 2048):
    src_p = Path(src)
    if not src_p.exists():
        raise FileNotFoundError(f'Missing image: {src}')
    dst_p = IMG_DIR / dst_name
    with Image.open(src_p) as im:
        if im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info):
            rgba = im.convert('RGBA')
            bg = Image.new('RGBA', rgba.size, (255, 255, 255, 255))
            im = Image.alpha_composite(bg, rgba).convert('RGB')
        else:
            im = im.convert('RGB')
        w, h = im.size
        if max(w, h) > max_dim:
            scale = max_dim / max(w, h)
            im = im.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
        im.save(dst_p, format='WEBP', quality=90, method=5)
    h = hashlib.sha256(dst_p.read_bytes()).hexdigest()[:8]
    return f'./images/{dst_name}?v={h}'

def stage_download_file(src: str, dst_name: str):
    src_p = Path(src)
    if not src_p.exists():
        raise FileNotFoundError(f'Missing download source: {src}')
    dst_p = DL_DIR / dst_name
    shutil.copy2(src_p, dst_p)
    h = hashlib.sha256(dst_p.read_bytes()).hexdigest()[:8]
    return f'./downloads/{dst_name}?v={h}', fmt_size(dst_p.stat().st_size)

def build_zip(dst_name: str, entries: list[tuple[str, str]]):
    dst_p = DL_DIR / dst_name
    with zipfile.ZipFile(dst_p, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=5) as zf:
        for src_str, arc_base in entries:
            src_p = Path(src_str)
            if src_p.is_dir():
                for child in sorted(src_p.rglob('*')):
                    if child.is_file() and not child.name.startswith('.'):
                        zf.write(child, arcname=f'{arc_base}/{child.relative_to(src_p)}')
            elif src_p.is_file():
                zf.write(src_p, arcname=arc_base)
    return f'./downloads/{dst_name}', fmt_size(dst_p.stat().st_size)

def read_csv_rows(path_str: str):
    if not path_str:
        return []
    p = Path(path_str)
    if not p.is_file():
        return []
    with p.open('r', encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))

def read_glb_nodes(glb_path: str):
    p = Path(glb_path)
    with p.open('rb') as f:
        f.read(12)
        clen, _ = struct.unpack('<I4s', f.read(8))
        j = json.loads(f.read(clen).decode('utf-8'))
    nodes = j.get('nodes', [])
    meshes = j.get('meshes', [])
    accs = j.get('accessors', [])
    mats = j.get('materials', [])
    mat_list = []
    for m in mats:
        bcf = m.get('pbrMetallicRoughness', {}).get('baseColorFactor', [0.8, 0.8, 0.8, 1.0])
        def lin2srgb(c):
            c = max(0.0, min(1.0, float(c)))
            return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055
        hex_c = '#' + ''.join(f'{int(round(lin2srgb(v) * 255)):02x}' for v in bcf[:3])
        mat_list.append({'name': m.get('name', ''), 'hex': hex_c})

    info = {}
    gmin = np.array([1e9, 1e9, 1e9])
    gmax = np.array([-1e9, -1e9, -1e9])
    for n in nodes:
        if 'mesh' not in n:
            continue
        m = meshes[n['mesh']]
        t = np.array(n.get('translation', [0, 0, 0]), dtype=float)
        nmin = np.array([1e9, 1e9, 1e9])
        nmax = np.array([-1e9, -1e9, -1e9])
        used_mats = []
        for pr in m.get('primitives', []):
            acc = accs[pr['attributes']['POSITION']]
            if 'min' in acc and 'max' in acc:
                nmin = np.minimum(nmin, np.array(acc['min']) + t)
                nmax = np.maximum(nmax, np.array(acc['max']) + t)
            if 'material' in pr:
                mn = mats[pr['material']].get('name', '')
                if mn not in used_mats:
                    used_mats.append(mn)
        gmin = np.minimum(gmin, nmin)
        gmax = np.maximum(gmax, nmax)
        info[n['name']] = {
            'min': (nmin * 1000).tolist(),
            'max': (nmax * 1000).tolist(),
            'center': (((nmin + nmax) / 2) * 1000).tolist(),
            'size': ((nmax - nmin) * 1000).tolist(),
            'materials': used_mats,
        }
    return {
        'boundsMin': (gmin * 1000).tolist(),
        'boundsMax': (gmax * 1000).tolist(),
        'sizeMm': ((gmax - gmin) * 1000).tolist(),
        'materials': mat_list,
        'nodes': info,
    }

def classify_part(code: str, name: str):
    if code.startswith('P') or '销' in name or '方块' in name or '方柱' in name or '支架' in name:
        return 'pins', '内部插销'
    if any(k in name for k in ['镰', '刀', '刃', '镡', '柄', '尾帽', '手', '臂', '袖']):
        return 'arms', '双臂与兵器'
    if any(k in name for k in ['耳坠', '耳内衬', '耳心', '耳廓', '外耳', '内耳', '小耳朵']):
        return 'ears', '双耳与配饰'
    if code.startswith('F') or any(k in name for k in ['脸', '面', '眼', '瞳', '齿', '鼻', '眉', '笑', '下巴', '火焰纹']):
        return 'face', '面部与五官'
    if code.startswith('H') or any(k in name for k in ['发', '后脑']):
        return 'head', '发壳与头雕'
    if any(k in name for k in ['足', '脚', '履', '鞋']):
        return 'feet', '双足与草履'
    return 'torso', '躯干与衣装'

def compute_offsets(glb_meta: dict, real_offsets=None):
    grouped = {}
    exploded = {}
    group_vec = {
        'feet':  [0.0, -14.0, 0.0],
        'torso': [0.0, 4.0, 0.0],
        'pins':  [0.0, 14.0, -18.0],
        'arms':  [0.0, 10.0, 10.0],
        'head':  [0.0, 44.0, -8.0],
        'face':  [0.0, 44.0, 42.0],
        'ears':  [0.0, 62.0, 16.0],
    }
    for node_name, nd in glb_meta['nodes'].items():
        code = node_name.split()[0]
        grp, _ = classify_part(code, node_name)
        cx, cy, cz = nd['center']
        gx, gy, gz = list(group_vec.get(grp, [0.0, 0.0, 0.0]))
        if grp == 'arms':
            gx += (36.0 if cx > 0 else -36.0)
        elif grp == 'feet':
            gx += (10.0 if cx > 0 else -10.0)
        elif grp == 'ears':
            gx += (22.0 if cx > 2 else (-22.0 if cx < -2 else 0.0))
        grouped[node_name] = [round(gx, 2), round(gy, 2), round(gz, 2)]

        if real_offsets and node_name in real_offsets:
            exploded[node_name] = real_offsets[node_name]
            continue

        ex, ey, ez = gx * 1.15, gy * 1.25, gz * 1.15
        if grp == 'feet':
            ey = -22.0
            ex = 18.0 if cx > 0 else -18.0
            ez = 8.0
        elif grp == 'torso':
            if any(k in node_name for k in ['裤', '袴']):
                ey = -4.0
            elif any(k in node_name for k in ['腰', '带']):
                ey = 12.0
                ez = 16.0
            elif any(k in node_name for k in ['领', '胸袋', '金扣']):
                ey = 28.0
                ez = 34.0 + (4.0 if '上排' in node_name else (-4.0 if '下排' in node_name else 0.0))
            else:
                ey = 24.0
        elif grp == 'arms':
            side = 1.0 if cx >= 0 else -1.0
            if any(k in node_name for k in ['袖', '臂']):
                ex = side * 44.0
                ey = 24.0
            elif any(k in node_name for k in ['刀镡', '镡']):
                ex = side * 86.0
                ey = 30.0
                ez = 34.0
            elif any(k in node_name for k in ['尾帽']):
                ex = side * 74.0
                ey = 4.0
                ez = 12.0
            elif any(k in node_name for k in ['柄']):
                ex = side * 82.0
                ey = 18.0
                ez = 24.0
            else:
                ex = side * 98.0
                ey = 42.0
                ez = 42.0
        elif grp == 'head':
            ey = 58.0
            ez = -12.0
        elif grp == 'face':
            ey = 58.0
            if any(k in node_name for k in ['面壳']):
                ez = 44.0
            elif any(k in node_name for k in ['火焰']):
                ez = 76.0
                ey = 66.0
                ex = cx * 0.55
            elif any(k in node_name for k in ['眼', '眉']):
                ez = 68.0
                ey = 62.0 if '眉' in node_name else 58.0
            elif any(k in node_name for k in ['齿', '笑']):
                ez = 64.0
                ey = 48.0
            else:
                ez = 62.0
        elif grp == 'ears':
            side = 1.0 if cx >= 0 else -1.0
            if '耳坠' in node_name:
                ex = side * 44.0
                ey = 50.0
                ez = 16.0
            elif '小耳朵' in node_name:
                ex = side * 34.0
                ey = 58.0
                ez = 6.0
            elif '内耳' in node_name or '耳内衬' in node_name:
                ex = side * 24.0
                ey = 84.0
                ez = 28.0
            else:
                ex = side * 22.0
                ey = 90.0
                ez = -8.0
        elif grp == 'pins':
            if '火焰' in node_name:
                ex = cx * 0.55
                ey = 64.0
                ez = 60.0
            else:
                ex = cx * 0.8
                ey = (cy - 75.0) * 0.75 + 24.0
                ez = 22.0 if '面' in node_name else (-22.0 if cz < 0 else 16.0)
        exploded[node_name] = [round(float(ex), 2), round(float(ey), 2), round(float(ez), 2)]
    return grouped, exploded

def parse_parts_and_plates(glb_meta: dict, parts_csv: str, plates_csv: str, colors_csv: str):
    parts_rows = read_csv_rows(parts_csv)
    plates_rows = read_csv_rows(plates_csv)
    colors_rows = read_csv_rows(colors_csv)

    by_code = {}
    for r in parts_rows:
        code = (r.get('编号') or r.get('件号') or '').strip()
        if code:
            by_code[code] = r

    parts_out = []
    for node_name, nd in glb_meta['nodes'].items():
        code = node_name.split()[0]
        label = node_name[len(code):].strip() or node_name
        grp, grp_label = classify_part(code, node_name)
        r = by_code.get(code, {})
        plate = (r.get('盘号') or r.get('工程文件') or '').strip()
        filament = (r.get('材质颜色') or r.get('耗材') or r.get('成品用色') or '').strip()
        tip = (
            r.get('装配与打印提示')
            or r.get('装配提示')
            or r.get('装配提示（左右均按正面图）')
            or r.get('装配与方向')
            or r.get('备注')
            or ''
        ).strip()
        min_wall = (r.get('抽样最薄 mm') or r.get('壁厚抽样低值 mm') or '').strip()
        parts_out.append({
            'nodeName': node_name,
            'code': code,
            'label': label,
            'group': grp,
            'groupLabel': grp_label,
            'plate': plate,
            'filament': filament,
            'tip': tip,
            'minWallMm': min_wall,
            'sizeMm': [round(v, 2) for v in nd['size']],
            'centerMm': [round(v, 2) for v in nd['center']],
            'materials': nd['materials'],
        })

    plates_out = []
    for r in plates_rows:
        pno = (r.get('盘号') or r.get('工程') or '').strip()
        if not pno or not re.match(r'^\d', pno):
            continue
        pno_clean = pno.replace('.3mf', '')
        parts_str = (r.get('打印件') or r.get('零件编号') or r.get('编号') or '').strip()
        part_codes = re.findall(r'[A-Z]\d{2}', parts_str)
        c1 = (r.get('耗材 1') or r.get('左 1 保持') or '').strip()
        c2 = (r.get('耗材 2') or r.get('右 2 起始') or '').strip()
        c3 = (r.get('右 2 暂停后换入') or '').strip()
        colors_list = [x for x in [c1, c2, c3] if x and x != '闲置']
        weight_str = (r.get('总耗材 g（含支撑、擦料等）') or r.get('本盘切片合计 g') or '').strip()
        time_str = (r.get('预计用时') or r.get('时长（小时:分钟）') or '').strip()
        title_str = (r.get('用途') or r.get('打印内容') or '').strip()
        if not title_str and not parts_str:
            continue
        plates_out.append({
            'plate': pno_clean,
            'title': title_str,
            'parts': parts_str,
            'partCodes': part_codes,
            'colors': ' + '.join(colors_list),
            'weight': f"{weight_str} g" if weight_str and not weight_str.endswith('g') else weight_str,
            'time': time_str,
            'note': (r.get('注意事项') or r.get('摆放与拆料') or '').strip(),
        })

    colors_out = []
    for r in colors_rows:
        cname = (r.get('色名') or r.get('颜色') or r.get('耗材颜色') or r.get('名称') or '').strip()
        chex = (r.get('参考色') or r.get('屏幕参考色') or r.get('色号') or '').strip()
        grams = (r.get('正式用量估计 g') or r.get('正式盘估算 g') or r.get('总克数 g') or '').strip()
        pl = (r.get('对应正式盘号') or r.get('左 1 盘号') or r.get('涉及盘号') or '').strip()
        if cname:
            colors_out.append({'name': cname, 'hex': chex, 'grams': grams, 'plates': pl})
    return parts_out, plates_out, colors_out

# ===== 1. Design Original Turnaround Sheets (原图照片) =====
SRC_NEZUKO = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_0_1798005559785.jpg'
SRC_TANJIRO_V1 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1_1798005559785.jpg'
SRC_TANJIRO_V2 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798028489072.jpg'
SRC_TANJIRO_V3 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_2_1798032956368.jpg'
SRC_TANJIRO = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_3_1798032956368.jpg'
SRC_GYUTARO_V1 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_0_1798032956368.jpg'
SRC_GYUTARO = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1_1798032956368.jpg'
SRC_AKAZA = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798024077149.jpg'
SRC_ZENITSU_V1 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798025370050.jpg'
SRC_ZENITSU_V2 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798031963623.jpg'
SRC_ZENITSU = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798032814939.jpg'
SRC_INOSUKE = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798025660452.jpg'
SRC_SQUIRTLE = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798025799069.jpg'
SRC_KOKUSHIBO = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798028392333.jpg'
SRC_DOUMA_V1 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798028664115.jpg'
SRC_DOUMA_V2 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798029114074.jpg'
SRC_DOUMA_V3 = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798029595143.jpg'
SRC_DOUMA = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798029597398.jpg'
SRC_GYOKKO = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798031087712.jpg'
SRC_ZOHAKUTEN = '/Users/qianzhang/Library/Application Support/orca/agy-sessions/2cc72832139ca4afaa46ec2c794112be/brain/651aa370-0efd-4f66-ad72-666b34edd8f7/.user_uploaded/uploaded_media_1798039942229.jpg'

img_nezuko = copy_img(SRC_NEZUKO, 'nezuko-turnaround.webp')
img_tanjiro_v1 = copy_img(SRC_TANJIRO_V1, 'tanjiro-v1-uniform.webp')
img_tanjiro_v2 = copy_img(SRC_TANJIRO_V2, 'tanjiro-v2-fur-chest.webp')
img_tanjiro_v3 = copy_img(SRC_TANJIRO_V3, 'tanjiro-v3-beige-fur.webp')
img_tanjiro = copy_img(SRC_TANJIRO, 'tanjiro-turnaround.webp')
img_gyutaro_v1 = copy_img(SRC_GYUTARO_V1, 'gyutaro-v1-pants.webp')
img_gyutaro = copy_img(SRC_GYUTARO, 'gyutaro-green-ears.webp')
img_akaza = copy_img(SRC_AKAZA, 'akaza-turnaround.webp')
img_zenitsu_v1 = copy_img(SRC_ZENITSU_V1, 'zenitsu-v1-beige-fur.webp')
img_zenitsu_v2 = copy_img(SRC_ZENITSU_V2, 'zenitsu-v2-gold-belt.webp')
img_zenitsu = copy_img(SRC_ZENITSU, 'zenitsu-turnaround.webp')
img_inosuke = copy_img(SRC_INOSUKE, 'inosuke-turnaround.webp')
img_squirtle = copy_img(SRC_SQUIRTLE, 'squirtle-turnaround.webp')
img_kokushibo = copy_img(SRC_KOKUSHIBO, 'kokushibo-turnaround.webp')
img_douma_v1 = copy_img(SRC_DOUMA_V1, 'douma-v1-hakama.webp')
img_douma_v2 = copy_img(SRC_DOUMA_V2, 'douma-v2-hakama-refined.webp')
img_douma_v3 = copy_img(SRC_DOUMA_V3, 'douma-v3-fur-belt.webp')
img_douma = copy_img(SRC_DOUMA, 'douma-turnaround.webp')
img_gyokko = copy_img(SRC_GYOKKO, 'gyokko-turnaround.webp')
img_zohakuten = copy_img(SRC_ZOHAKUTEN, 'zohakuten-turnaround.webp')

# ===== 2. Finished Product & Blueprint Render Sheets (打印成品与工程图) =====
gyu_prod_3view = copy_img('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/双镰小怪兽-三面预览.png', 'gyutaro-prod-3view.webp')
gyu_prod_pegs  = copy_img('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/方块插接预览.png', 'gyutaro-prod-pegs.webp')
gyu_prod_face  = copy_img('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/面部调整对比.png', 'gyutaro-prod-face.webp')

tan_prod_hero   = copy_img('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/彩色成品渲染.png', 'tanjiro-prod-hero.webp')
tan_prod_3view  = copy_img('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/三视尺寸图.png', 'tanjiro-prod-3view.webp')
tan_prod_head   = copy_img('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/头部拆件总览.png', 'tanjiro-prod-head.webp')
tan_prod_exp    = copy_img('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/插销装配分解图.png', 'tanjiro-prod-explode.webp')
tan_prod_plates = copy_img('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/20盘换料清单.png', 'tanjiro-prod-plates.webp')
tan_prod_face   = copy_img('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/肤色眉骨斜侧.png', 'tanjiro-prod-face.webp')

# ===== 3. Stage Real Downloadable Print Packages & Blueprints (Clean ASCII URLs + Chinese download names) =====
dl_gyu_pdf, sz_gyu_pdf = stage_download_file(
    '/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/00-打印与插销装配图纸.pdf',
    'gyutaro-v2.1-blueprint.pdf'
)
dl_gyu_3mf, sz_gyu_3mf = build_zip(
    'gyutaro-v2.1-3mf-kit.zip',
    [
        ('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/3MF', '3MF'),
        ('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/逐盘装料表.csv', '逐盘装料表.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/零件与壁厚.csv', '零件与壁厚.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/00-先读我.txt', '00-先读我.txt'),
    ]
)
dl_gyu_bom, sz_gyu_bom = build_zip(
    'gyutaro-v2.1-bom.zip',
    [
        ('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/逐盘装料表.csv', '逐盘装料表.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/零件与壁厚.csv', '零件与壁厚.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/00-先读我.txt', '00-先读我.txt'),
    ]
)
dl_gyu_img, sz_gyu_img = stage_download_file(SRC_GYUTARO, 'gyutaro-turnaround.jpg')
dl_gyu_img_v1, sz_gyu_img_v1 = stage_download_file(SRC_GYUTARO_V1, 'gyutaro-v1-pants.jpg')

dl_tan_pdf, sz_tan_pdf = stage_download_file(
    '/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/X2D_160mm_炭治郎_内耳与侧耳分件版_插销装配图册.pdf',
    'tanjiro-v5-blueprint.pdf'
)
dl_tan_3mf, sz_tan_3mf = build_zip(
    'tanjiro-v5-3mf-kit.zip',
    [
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/3MF', '3MF'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/20盘换料清单.png', '20盘换料清单.png'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/分色备料.csv', '分色备料.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/逐盘装料与换色.csv', '逐盘装料与换色.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/零件尺寸与壁厚.csv', '零件尺寸与壁厚.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/先读我.txt', '先读我.txt'),
    ]
)
dl_tan_bom, sz_tan_bom = build_zip(
    'tanjiro-v5-bom.zip',
    [
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/20盘换料清单.png', '20盘换料清单.png'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/三视尺寸图.png', '三视尺寸图.png'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/分色备料.csv', '分色备料.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/逐盘装料与换色.csv', '逐盘装料与换色.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/零件尺寸与壁厚.csv', '零件尺寸与壁厚.csv'),
        ('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/先读我.txt', '先读我.txt'),
    ]
)
dl_tan_img, sz_tan_img = stage_download_file(SRC_TANJIRO, 'tanjiro-turnaround.jpg')
dl_tan_img_v3, sz_tan_img_v3 = stage_download_file(SRC_TANJIRO_V3, 'tanjiro-v3-beige-fur.jpg')
dl_tan_img_v2, sz_tan_img_v2 = stage_download_file(SRC_TANJIRO_V2, 'tanjiro-v2-fur-chest.jpg')
dl_tan_img_v1, sz_tan_img_v1 = stage_download_file(SRC_TANJIRO_V1, 'tanjiro-v1-uniform.jpg')
dl_nez_img, sz_nez_img = stage_download_file(SRC_NEZUKO, 'nezuko-turnaround.jpg')
dl_aka_img, sz_aka_img = stage_download_file(SRC_AKAZA, 'akaza-turnaround.jpg')
dl_zen_img, sz_zen_img = stage_download_file(SRC_ZENITSU, 'zenitsu-turnaround.jpg')
dl_zen_img_v2, sz_zen_img_v2 = stage_download_file(SRC_ZENITSU_V2, 'zenitsu-v2-gold-belt.jpg')
dl_zen_img_v1, sz_zen_img_v1 = stage_download_file(SRC_ZENITSU_V1, 'zenitsu-v1-beige-fur.jpg')
dl_ino_img, sz_ino_img = stage_download_file(SRC_INOSUKE, 'inosuke-turnaround.jpg')
dl_squ_img, sz_squ_img = stage_download_file(SRC_SQUIRTLE, 'squirtle-turnaround.jpg')
dl_kok_img, sz_kok_img = stage_download_file(SRC_KOKUSHIBO, 'kokushibo-turnaround.jpg')
dl_dou_img, sz_dou_img = stage_download_file(SRC_DOUMA, 'douma-turnaround.jpg')
dl_dou_img_v3, sz_dou_img_v3 = stage_download_file(SRC_DOUMA_V3, 'douma-v3-fur-belt.jpg')
dl_dou_img_v2, sz_dou_img_v2 = stage_download_file(SRC_DOUMA_V2, 'douma-v2-hakama-refined.jpg')
dl_dou_img_v1, sz_dou_img_v1 = stage_download_file(SRC_DOUMA_V1, 'douma-v1-hakama.jpg')
dl_gyo_img, sz_gyo_img = stage_download_file(SRC_GYOKKO, 'gyokko-turnaround.jpg')
dl_zoh_img, sz_zoh_img = stage_download_file(SRC_ZOHAKUTEN, 'zohakuten-turnaround.jpg')

# ===== 4. Extract 3D Node Metadata & Explosion Offsets =====
gyu_asm = read_glb_nodes('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/双镰小怪兽-160mm.glb')
gyu_exp = read_glb_nodes('/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/双镰小怪兽-分解示意.glb')
gyu_real_offsets = {}
for name, n_asm in gyu_asm['nodes'].items():
    if name in gyu_exp['nodes']:
        c0 = np.array(n_asm['center'])
        c1 = np.array(gyu_exp['nodes'][name]['center'])
        gyu_real_offsets[name] = [round(float(v), 2) for v in (c1 - c0)]

tanjiro_glb = read_glb_nodes('/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/160mm_彩色装配.glb')

gyu_grp, gyu_exp_map = compute_offsets(gyu_asm, gyu_real_offsets)
tan_grp, tan_exp = compute_offsets(tanjiro_glb)

gyu_parts, gyu_plates, _ = parse_parts_and_plates(
    gyu_asm,
    '/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/零件与壁厚.csv',
    '/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/逐盘装料表.csv',
    '',
)
tan_parts, tan_plates, tan_colors = parse_parts_and_plates(
    tanjiro_glb,
    '/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/零件尺寸与壁厚.csv',
    '/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/逐盘装料与换色.csv',
    '/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/分色备料.csv',
)

gyu_glb_sz = fmt_size((ROOT / 'public' / 'models' / 'gyutaro-v2.1.glb').stat().st_size) if (ROOT / 'public' / 'models' / 'gyutaro-v2.1.glb').exists() else '5.7 MB'
tan_glb_sz = fmt_size((ROOT / 'public' / 'models' / 'tanjiro-v5.glb').stat().st_size) if (ROOT / 'public' / 'models' / 'tanjiro-v5.glb').exists() else '3.8 MB'

catalog = {
    'brand': {
        'name': '造物工坊',
        'en': '3DPRINT LAB',
        'tagline': '原创实用生活器物 · 私人与企业定制 · 网页 3D 在线拆解工坊',
        'contact': {
            'wechat': '3DPRINT_LAB_STUDIO',
            'email': 'studio@3dprint-lab.design',
            'hours': '周一至周日 10:00 – 22:00（48 小时内提供报价与三视图排期）',
            'note': '自主版权原创器物支持现货改色与企业小批量定制（10–500 件免开模）；私人来图支持 1 件起订与打印前网页 3D 拆解验货',
        },
    },
    'originals': [
        {
            'id': 'mod-tray',
            'code': 'MOD-01',
            'badge': '自主版权 · 桌搭收纳',
            'name': '模块化磁吸桌面收纳与笔筒组',
            'enName': 'MODULAR DESK TRAY & PEN CUP',
            'dims': '180 × 110 × 95 mm',
            'spec': '可自由拼接托盘、圆角笔筒与名片卡槽 · 0.12 mm 哑光细腻层纹 · 支持侧面定制企业 LOGO 浮雕',
            'swatches': ['#f3efe6', '#d15628', '#23262e', '#1a7d74'],
            'tags': ['自主版权无顾虑', '支持印刻 LOGO', '10–500 件免开模'],
            'formValue': '自有原创 · MOD-01 模块化桌面收纳与笔筒组',
            'defaultColorway': '陶白 × 焦糖橙 × 曜石炭',
            'svgKind': 'organizer',
        },
        {
            'id': 'orig-bank',
            'code': 'BANK-02',
            'badge': '自主版权 · 实用存钱罐',
            'name': '原创几何治愈系桌面存钱罐',
            'enName': 'ORIGINAL GEOMETRIC PIGGY BANK',
            'dims': '135 × 135 × 150 mm',
            'spec': '背部隐藏硬币投币槽 + 底部旋盖无损取币结构 · 分色免手涂直印 · 适配乔迁/生日/品牌伴手礼',
            'swatches': ['#e8dfd1', '#1a7d74', '#d15628', '#d9a441'],
            'tags': ['底部旋盖取币', '可改品牌配色', '支持礼盒定制'],
            'formValue': '自有原创 · BANK-02 原创几何治愈系桌面存钱罐',
            'defaultColorway': '暖沙白 × 松石青 × 琥珀金',
            'svgKind': 'piggybank',
        },
        {
            'id': 'rib-vase',
            'code': 'VASE-03',
            'badge': '自主版权 · 建筑美学',
            'name': '建筑棱纹干花花器与香薰底座',
            'enName': 'ARCHITECTURAL RIBBED VASE SET',
            'dims': 'Ø 96 × 165 mm',
            'spec': '双层卡扣分色底座 + 参数化浮雕棱纹瓶身 · 呈现陶瓷般温润哑光触感 · 适配干花/永生花与扩香石',
            'swatches': ['#f6f2ea', '#c86036', '#6b7e73', '#2a2d34'],
            'tags': ['哑光陶瓷触感', '双色插销底座', '家居 / 礼赠优选'],
            'formValue': '自有原创 · VASE-03 建筑棱纹干花花器与香薰底座',
            'defaultColorway': '暖陶白 × 窑变橙 × 鼠尾草灰',
            'svgKind': 'vase',
        },
        {
            'id': 'desk-dock',
            'code': 'DOCK-04',
            'badge': '自主版权 · 效率桌面',
            'name': '手机 / 耳机 / 钥匙一体理线支架',
            'enName': 'MULTI-DEVICE DESK STAND',
            'dims': '148 × 105 × 140 mm',
            'spec': '60° 人体工学倾角手机槽 + 隐藏式充电线走线槽 + 耳机挂架与底层小物托盘 · 稳固配重防滑',
            'swatches': ['#23262e', '#f2ede3', '#d15628', '#3c7a96'],
            'tags': ['隐藏充电理线槽', '多色分件直出', '支持铭牌刻字'],
            'formValue': '自有原创 · DOCK-04 手机/耳机/钥匙一体理线支架',
            'defaultColorway': '曜石炭 × 暖石白 × 陶土橙',
            'svgKind': 'dock',
        },
    ],
    'series': [
        {
            'id': 'demon-labubu',
            'badge': 'IP 工艺实验 01 · 复杂分色手办',
            'shortName': '鬼灭 × LABUBU',
            'name': '鬼灭之刃 × LABUBU 精密分色实验线',
            'enName': 'DEMON SLAYER × LABUBU CRAFT LAB',
            'subtitle': '验证 29–35 件实心插销免胶免手涂多色结构工艺',
            'desc': '以高复杂度动漫角色验证拓竹 X2D 多色分件极限：现已集齐上弦壹至陆全员与鬼杀队主角团共 10 款高清三视图，并开放 2 款完整网页 3D 爆炸拆解工程供工艺交流。',
            'accent': '#2c8c5e',
            'accent2': '#c94a3d',
            'highlights': ['上弦壹至陆全员集齐', '29–35 件插销分色', '网页 3D 拆解验货样机', 'PDF + 3MF 图纸直下'],
            'roadmap': ['妓夫太郎 V2.1（3D 可拆）', '灶门炭治郎 V5（3D 可拆）', '10 款三视图档案开放检视'],
        },
        {
            'id': 'pokemon-life',
            'badge': 'IP 工艺实验 02 · 角色 × 生活器物',
            'shortName': '宝可梦 × 生活用品',
            'name': '宝可梦 × 实用生活器物实验线',
            'enName': 'POKÉMON × LIFESTYLE CRAFT LAB',
            'subtitle': '验证「IP 造型语言 × 日常实用结构」的工程落地能力',
            'desc': '展示如何将圆润可爱的角色造型无违和地转化为实用桌面器物——首发「坐姿杰尼龟存钱罐」内置背部隐藏投币槽，后续围绕笔筒、收纳盒与支架探索更多功能结合方式（亦支持用您自有形象同款定制）。',
            'accent': '#287eb8',
            'accent2': '#c47a3b',
            'highlights': ['造型 + 功能融合演示', '硬币存钱罐结构定稿', '免手涂多色分件直印', '支持自有形象同款定制'],
            'roadmap': ['杰尼龟存钱罐（首发三视图）', '笔筒 / 收纳盒结构验证', '可按自有 IP 定制同款器物'],
        },
    ],
    'characters': [
        {
            'id': 'gyutaro',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'upper',
            'rankKanji': '陆',
            'rankLabel': '上弦之陆',
            'name': '妓夫太郎',
            'enName': 'GYUTARO',
            'subtitle': '双血镰 · V2.1 面部微调版 · 29 件方块插销装配',
            'tagline': '全绿发绿耳与黑绿挑染双配色方案 · 实心方块零胶定位',
            'has3D': True,
            'printReady': True,
            'accent': '#85d62d',
            'accent2': '#e23f4d',
            'sizeMm': [round(v, 2) for v in gyu_asm['sizeMm']],
            'nominalHeightMm': 160.0,
            'stats': {'parts': 29, 'plates': 13, 'colors': 10, 'weight': '275.7 g', 'time': '29h 59m'},
            'versions': [
                {'id': 'v2.1', 'label': 'Ver. 2.1 面部微调版', 'short': 'V2.1', 'model': './models/gyutaro-v2.1.glb', 'note': '移除额头与两颊散斑，保留鼻梁黑纹、鼻头与笑线，29 件方块插销装配'},
            ],
            'defaultVersion': 'v2.1',
            'materialNames': {
                'ink': '炭黑发/裤', 'lime': '嫩芽绿发梢', 'olive': '橄榄黄字瞳', 'pink': '耳衬色',
                'red': '血镰绯红', 'wine': '血纹暗红', 'plum': '暗梅紫腰带', 'ash': '石墨灰毛衣',
                'skin': '蜜桃肤', 'snow': '暖白齿眼'
            },
            'materials': gyu_asm['materials'],
            'presets': [
                {
                    'id': 'green-full-black-inner',
                    'name': '全绿发 · 绿耳黑衬',
                    'desc': '与设计原图一致（全绿发耳 + 炭黑内耳）',
                    'swatches': ['#74c828', '#1f2024', '#d4262a', '#4c4c50'],
                    'overrides': {'lime': '#83d633'},
                    'nodeOverrides': {
                        'H01 发壳与双耳': {'ink': '#70c226', 'lime': '#86d936'},
                        'H02 左耳内衬': {'pink': '#1f2024'},
                        'H03 右耳内衬': {'pink': '#1f2024'},
                    }
                },
                {
                    'id': 'v2-original',
                    'name': '黑绿挑染 · 粉耳原版',
                    'desc': 'X2D V2.1 实切原厂黑发绿梢 + 藕粉内耳',
                    'swatches': ['#242326', '#A4C43C', '#E8949B', '#B53332'],
                    'overrides': {},
                    'nodeOverrides': {}
                },
                {
                    'id': 'blood-toxic',
                    'name': '血镰幽毒',
                    'desc': '荧毒翠发 × 炽绯血镰 × 玄黑毛衣',
                    'swatches': ['#5ee048', '#15151a', '#ff2e3d', '#541a31'],
                    'overrides': {'lime': '#5ee048', 'red': '#ff2e3d', 'ash': '#2a2b33'},
                    'nodeOverrides': {
                        'H01 发壳与双耳': {'ink': '#3da82d', 'lime': '#6cf054'},
                        'H02 左耳内衬': {'pink': '#18181f'},
                        'H03 右耳内衬': {'pink': '#18181f'},
                    }
                },
                {
                    'id': 'resin',
                    'name': '素模灰阶',
                    'desc': '工业雕塑审形灰模',
                    'swatches': ['#8f939e', '#636875', '#b8bcc7', '#d8dbe3'],
                    'overrides': {'ink': '#585d69', 'lime': '#9ca1ad', 'olive': '#b3b8c4', 'pink': '#a6abb8', 'red': '#7c818f', 'wine': '#626673', 'plum': '#6f7482', 'ash': '#7b808c', 'skin': '#aeb3bf', 'snow': '#d9dce6'},
                    'nodeOverrides': {}
                },
            ],
            'defaultPreset': 'green-full-black-inner',
            'callouts': [
                {'node': 'H01 发壳与双耳', 'label': '全绿发壳与双耳', 'side': 'right'},
                {'node': 'F01 上脸面壳', 'label': '上弦陆精修面壳', 'side': 'left'},
                {'node': 'D01 左镰刀与贯穿柄', 'label': '左血镰与贯穿柄', 'side': 'left'},
                {'node': 'D02 右镰刀与贯穿柄', 'label': '右血镰与贯穿柄', 'side': 'right'},
                {'node': 'B04 两色交叠腰带', 'label': '绯红暗梅交叠腰带', 'side': 'left'},
                {'node': 'P02 腰部直方柱', 'label': '实心方块插销骨架', 'side': 'right'},
            ],
            'offsetsGrouped': gyu_grp,
            'offsetsExploded': gyu_exp_map,
            'parts': gyu_parts,
            'plates': gyu_plates,
            'designSheet': {
                'src': img_gyutaro,
                'title': '上弦之陆 · 妓夫太郎 设计原图（V2 绿耳·全身毛绒版）',
                'spec': '正视图 / 侧视图 / 背面 · 全绿发壳绿耳黑衬 + 全身深灰黑毛绒双腿 + 双血镰',
                'downloadUrl': dl_gyu_img,
                'downloadSize': sz_gyu_img,
                'palette': ['#74c828', '#1f2024', '#d4262a', '#713649', '#f1be9d'],
            },
            'designVersions': [
                {
                    'id': 'v2-full-fur',
                    'short': 'V2 全身毛绒',
                    'label': 'V2 · 绿耳黑衬 + 全身深灰黑毛绒腿（最新）',
                    'src': img_gyutaro,
                    'title': '上弦之陆 · 妓夫太郎 三视图（V2 全身毛绒版）',
                    'spec': '正视图 / 侧视图 / 背面 · 绿耳黑衬 + 全身深灰黑毛绒腿 + 绯红梅紫腰带双血镰',
                    'downloadUrl': dl_gyu_img,
                    'downloadSize': sz_gyu_img,
                    'filename': '上弦之陆-妓夫太郎-V2全身毛绒版-设计三视图.jpg',
                },
                {
                    'id': 'v1-pants',
                    'short': 'V1 绿耳·黑裤',
                    'label': 'V1 · 绿耳黑衬 + 墨黑宽裤版（新标准三视图）',
                    'src': img_gyutaro_v1,
                    'title': '上弦之陆 · 妓夫太郎 三视图（V1 绿耳黑裤版）',
                    'spec': '正视图 / 侧视图 / 背面 · 绿耳黑衬 + 灰黑毛绒上身 + 墨黑宽裤与双血镰',
                    'downloadUrl': dl_gyu_img_v1,
                    'downloadSize': sz_gyu_img_v1,
                    'filename': '上弦之陆-妓夫太郎-V1绿耳黑裤版-设计三视图.jpg',
                },
            ],
            'finishedPhotos': [
                {'id': 'green-fur',    'title': 'V2 绿耳黑衬 · 全身毛绒腿版（最新三视图）', 'edition': '全绿发 · 绿耳黑衬', 'src': img_gyutaro, 'desc': '全身连贯深灰黑毛绒双腿设计，与 LABUBU 怪兽系列比例高度统一。'},
                {'id': 'green-pants',  'title': 'V1 绿耳黑衬 · 墨黑宽裤版（标准三视图）', 'edition': '全绿发 · 绿耳黑衬', 'src': img_gyutaro_v1, 'desc': '高饱和嫩绿发壳配炭黑内耳、墨黑宽裤与血纹双镰，与 V2.1 3D 实模一致。'},
                {'id': 'v21-render',   'title': 'V2.1 黑绿挑染 · 粉耳标准成品', 'edition': '黑绿挑染 · 粉耳原版', 'src': gyu_prod_3view, 'desc': '拓竹 X2D 双喷头直出 12 盘多色 PLA 分区渲染效果。'},
                {'id': 'face-diff',    'title': 'V2.1 面部精修微距对比', 'edition': '全绿发 · 绿耳黑衬', 'src': gyu_prod_face, 'desc': '移除额头与两颊散斑，保留干净肤色面壳、鼻梁黑纹与九齿笑线。'},
                {'id': 'pegs-check',   'title': '颈肩实心方块插销结构预览', 'edition': '全绿发 · 绿耳黑衬', 'src': gyu_prod_pegs, 'desc': '含 00 盘三档尺寸试配销，先试手感再印大件，免胶稳固承托双镰。'},
            ],
            'downloads': [
                {'title': '打印与插销装配图纸（PDF 全册）', 'format': 'PDF', 'size': sz_gyu_pdf, 'url': dl_gyu_pdf, 'filename': '上弦之陆-妓夫太郎-V2.1-打印与插销装配图纸.pdf', 'desc': '含装料表、00 试配盘对照、可拆支撑标注与分步插销组装图'},
                {'title': '拓竹 X2D 全套 13 盘 3MF 工程包', 'format': '3MF ZIP', 'size': sz_gyu_3mf, 'url': dl_gyu_3mf, 'filename': '上弦之陆-妓夫太郎-V2.1-X2D全套13盘3MF工程.zip', 'desc': '00_Fit 至 12_Scythes 完整 3MF 切片工程 + CSV + 先读我'},
                {'title': '逐盘装料表与逐件壁厚清单', 'format': 'CSV ZIP', 'size': sz_gyu_bom, 'url': dl_gyu_bom, 'filename': '上弦之陆-妓夫太郎-V2.1-装料表与壁厚清单.zip', 'desc': '耗材克重估算、打印时长、填充与每件最薄壁厚抽样数据'},
                {'title': '轻量化 3D 预览彩模（GLB）', 'format': 'GLB', 'size': gyu_glb_sz, 'url': './models/gyutaro-v2.1.glb', 'filename': '上弦之陆-妓夫太郎-V2.1-3D彩模.glb', 'desc': '29 个独立命名分件与材质，兼容 Blender / Bambu / Web 预览'},
                {'title': '高清设计原图三视图（V2 全身毛绒版 · 最新）', 'format': 'JPG', 'size': sz_gyu_img, 'url': dl_gyu_img, 'filename': '上弦之陆-妓夫太郎-V2全身毛绒版-设计三视图.jpg', 'desc': '正/侧/背标准三视角高分辨率全身毛绒腿设计图'},
                {'title': '高清设计原图三视图（V1 绿耳黑裤版）', 'format': 'JPG', 'size': sz_gyu_img_v1, 'url': dl_gyu_img_v1, 'filename': '上弦之陆-妓夫太郎-V1绿耳黑裤版-设计三视图.jpg', 'desc': '正/侧/背标准三视角高分辨率黑裤版设计图'},
            ],
            'gallery': [
                {'id': 'turn-v2', 'title': '妓夫太郎 V2 · 绿耳全身毛绒版', 'src': img_gyutaro, 'kind': 'turnaround'},
                {'id': 'turn-v1', 'title': '妓夫太郎 V1 · 绿耳黑裤版', 'src': img_gyutaro_v1, 'kind': 'turnaround'},
                {'id': 'prod',    'title': 'V2.1 工程分色三面预览', 'src': gyu_prod_3view, 'kind': 'render'},
                {'id': 'face',    'title': 'V2.1 面部微调对比图', 'src': gyu_prod_face, 'kind': 'diff'},
            ],
        },
        {
            'id': 'tanjiro',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'slayer',
            'rankKanji': '炭',
            'rankLabel': '鬼杀队',
            'name': '灶门炭治郎',
            'enName': 'TANJIRO KAMADO',
            'subtitle': '水之呼吸 · V5 内耳与侧耳分件版 · 35 件插销装配',
            'tagline': '肤色浮雕眉骨 · 独立樱粉内耳与额头火焰纹 · 20 盘双喷头工程',
            'has3D': True,
            'printReady': True,
            'accent': '#2fb886',
            'accent2': '#e05842',
            'sizeMm': [round(v, 2) for v in tanjiro_glb['sizeMm']],
            'nominalHeightMm': 160.0,
            'stats': {'parts': len(tan_parts), 'plates': 20, 'colors': 11, 'weight': '259.9 g', 'time': '20 盘工程'},
            'versions': [
                {'id': 'v5', 'label': 'Ver. 5 内耳与侧耳分件版', 'short': 'V5', 'model': './models/tanjiro-v5.glb', 'note': '35 件最新最终版 · 独立粉色内耳、两侧小耳、额头火焰纹与隐藏斜销'},
            ],
            'defaultVersion': 'v5',
            'materialNames': {
                '松石绿': '市松翠绿', '炭黑': '队服炭黑', '酒红': '酒红发壳', '深枣红': '深枣红瞳鼻',
                '朱红': '火焰纹朱红', '杏肤色': '杏桃肤色', '暖白': '腰带暖白', '金黄': '队服金扣',
                '铁灰': '刀镡铁灰', '草履棕': '草履浅棕', '樱粉': '樱粉内耳'
            },
            'materials': tanjiro_glb['materials'],
            'presets': [
                {'id': 'default', 'name': '市松正统', 'desc': '绿黑格羽织 × 酒红发壳（官方原色）', 'swatches': ['#23966d', '#1b1d21', '#732631', '#c73a32'], 'overrides': {}},
                {'id': 'hinokami', 'name': '火之神神乐', 'desc': '赤焰羽织 × 灼红日轮刀', 'swatches': ['#c73a2c', '#1b191d', '#8c1f2b', '#f2aa36'], 'overrides': {'松石绿': '#c73a2c', '铁灰': '#c73a2c', '金黄': '#f2aa36'}},
                {'id': 'water', 'name': '苍浪水息', 'desc': '深海蓝格羽织 × 银辉刀镡', 'swatches': ['#2b7cc9', '#161b26', '#692530', '#cdd7e6'], 'overrides': {'松石绿': '#2b7cc9', '铁灰': '#a7b4c9'}},
                {'id': 'resin', 'name': '素模灰阶', 'desc': '雕塑灰模审形', 'swatches': ['#8f939e', '#636875', '#b8bcc7', '#d8dbe3'], 'overrides': {'松石绿': '#808591', '炭黑': '#585d69', '酒红': '#6c707d', '深枣红': '#5c606c', '朱红': '#888d99', '杏肤色': '#aeb3bf', '暖白': '#dadde6', '金黄': '#c4c8d4', '铁灰': '#747985', '草履棕': '#9196a3', '樱粉': '#a1a6b3'}},
            ],
            'callouts': [
                {'node': 'H05  垂手侧粉色内耳', 'label': '独立樱粉内耳嵌片', 'side': 'right'},
                {'node': 'F05  额头火焰纹', 'label': '独立额头火焰纹与斜销', 'side': 'left'},
                {'node': 'E01  持刀侧耳坠', 'label': '日轮花札耳坠', 'side': 'left'},
                {'node': 'B01  市松羽织与上衣', 'label': '绿黑市松格羽织', 'side': 'right'},
                {'node': 'K01  弧形钝刃与定向刀茎', 'label': '日轮黑刀与十四辐透空镡', 'side': 'left'},
                {'node': 'P01  颈部大销', 'label': '全插销骨架系统', 'side': 'right'},
            ],
            'offsetsGrouped': tan_grp,
            'offsetsExploded': tan_exp,
            'parts': tan_parts,
            'plates': tan_plates,
            'filamentSummary': tan_colors,
            'designSheet': {
                'src': img_tanjiro,
                'title': 'LABUBU × 灶门炭治郎 3D 建模三视图（V4 酒红全毛版）',
                'spec': '正视图 / 侧视图 / 背面 · 全身酒红毛绒 + 银扣白腰带 + 绿黑市松羽织 + 怪兽脚爪',
                'downloadUrl': dl_tan_img,
                'downloadSize': sz_tan_img,
                'palette': ['#208462', '#702e39', '#1d2023', '#f2f0ea', '#b6242d'],
            },
            'designVersions': [
                {
                    'id': 'v4-burgundy-fur',
                    'short': 'V4 酒红全毛',
                    'label': 'V4 · 全身酒红毛绒 + 银扣白腰带 + 怪兽脚爪（最新）',
                    'src': img_tanjiro,
                    'title': 'LABUBU × 灶门炭治郎 三视图（V4 酒红全毛版）',
                    'spec': '全身酒红毛绒与发壳一体呼应 + 银扣白腰带 + 绿黑市松羽织 + 怪兽脚爪（最新迭代）',
                    'downloadUrl': dl_tan_img,
                    'downloadSize': sz_tan_img,
                    'filename': '灶门炭治郎-V4酒红全毛版-设计三视图.jpg',
                },
                {
                    'id': 'v3-beige-fur',
                    'short': 'V3 米黄全毛',
                    'label': 'V3 · 全身米黄毛绒 + 银扣白腰带 + 怪兽脚爪',
                    'src': img_tanjiro_v3,
                    'title': 'LABUBU × 灶门炭治郎 三视图（V3 米黄全毛版）',
                    'spec': '全身米黄毛绒身体与双腿 + 银扣白腰带 + 绿黑市松羽织 + 怪兽脚爪',
                    'downloadUrl': dl_tan_img_v3,
                    'downloadSize': sz_tan_img_v3,
                    'filename': '灶门炭治郎-V3米黄全毛版-设计三视图.jpg',
                },
                {
                    'id': 'v2-fur-chest',
                    'short': 'V2 毛绒胸·黑裤',
                    'label': 'V2 · 米黄毛绒内胸 + 墨黑队服裤草履版',
                    'src': img_tanjiro_v2,
                    'title': 'LABUBU × 灶门炭治郎 三视图（V2 毛绒胸黑裤版）',
                    'spec': '米黄毛绒内胸 + 墨黑队服宽裤与绑腿草履 + 绿黑市松格羽织',
                    'downloadUrl': dl_tan_img_v2,
                    'downloadSize': sz_tan_img_v2,
                    'filename': '灶门炭治郎-V2毛绒胸黑裤版-设计三视图.jpg',
                },
                {
                    'id': 'v1-uniform',
                    'short': 'V1 队服金扣',
                    'label': 'V1 · 鬼杀队服金扣内衬版',
                    'src': img_tanjiro_v1,
                    'title': 'LABUBU × 灶门炭治郎 三视图（V1 队服金扣版）',
                    'spec': '墨黑鬼杀队立领金扣内衬 + 绿黑市松格羽织 + 花札耳坠（对应 V5 3D 实模）',
                    'downloadUrl': dl_tan_img_v1,
                    'downloadSize': sz_tan_img_v1,
                    'filename': '灶门炭治郎-V1队服金扣版-设计三视图.jpg',
                },
            ],
            'finishedPhotos': [
                {'id': 'hero',   'title': '160mm 彩色成品渲染正面', 'edition': '市松正统', 'src': tan_prod_hero, 'desc': '肤色浮雕眉骨 + 11 色 PLA 分色直出，呈现细腻手工潮玩质感。'},
                {'id': 'orig-v4','title': 'V4 酒红全毛 + 白腰带版三视图（最新）', 'edition': '市松正统', 'src': img_tanjiro, 'desc': '全身酒红毛绒与发色一体呼应，配银扣白腰带与怪兽脚爪。'},
                {'id': 'orig-v3','title': 'V3 米黄全毛 + 白腰带版三视图', 'edition': '市松正统', 'src': img_tanjiro_v3, 'desc': '全身米黄毛绒身体双腿配银扣白腰带，纯正 LABUBU 潮玩质感。'},
                {'id': 'orig-v2','title': 'V2 毛绒胸口 + 黑裤草履版三视图', 'edition': '市松正统', 'src': img_tanjiro_v2, 'desc': '米黄毛绒内胸衔接墨黑队服宽裤与日式草履。'},
                {'id': 'orig-v1','title': 'V1 队服金扣版设计三视图', 'edition': '市松正统', 'src': img_tanjiro_v1, 'desc': '初代鬼杀队立领金扣内衬设计稿，对应当前 V5 3D 工程实模。'},
                {'id': '3view',  'title': 'A3 1:1 插销装配三视尺寸图', 'edition': '市松正统', 'src': tan_prod_3view, 'desc': '精确标注总高 160.00 mm × 宽 100.54 mm × 深 86.24 mm 与接缝基准。'},
                {'id': 'head',   'title': '头部拆件总览（内耳/侧耳/火焰纹）', 'edition': '市松正统', 'src': tan_prod_head, 'desc': '独立樱粉内耳、两侧小耳、额头火焰纹与隐藏斜销一图看清。'},
                {'id': 'exp',    'title': '全身 35 件插销装配分解示意', 'edition': '市松正统', 'src': tan_prod_exp, 'desc': '大销、肩销、面销、十四辐透空刀镡全结构分解路线。'},
                {'id': 'plates', 'title': '20 盘换料顺序优化清单', 'edition': '市松正统', 'src': tan_prod_plates, 'desc': '按推荐顺序打印可将盘间换卷从 25 次缩减至 15 次。'},
                {'id': 'face',   'title': '肤色眉骨斜侧微距渲染', 'edition': '市松正统', 'src': tan_prod_face, 'desc': '一体浮雕杏肤色眉骨，过渡自然无拼接缝隙。'},
            ],
            'downloads': [
                {'title': '插销装配图册（16 页高清 PDF）', 'format': 'PDF', 'size': sz_tan_pdf, 'url': dl_tan_pdf, 'filename': '灶门炭治郎-V5-X2D插销装配图册.pdf', 'desc': 'A3 等比例三视图、逐盘装料表、拆支撑指引与头部/刀柄装配图解'},
                {'title': '拓竹 X2D 全套 20 盘 3MF 工程包', 'format': '3MF ZIP', 'size': sz_tan_3mf, 'url': dl_tan_3mf, 'filename': '灶门炭治郎-V5-X2D全套20盘3MF工程.zip', 'desc': '00_Fit 至 20 盘完整 3MF 工程 + 换料清单图 + CSV + 先读我'},
                {'title': '20 盘换料清单与尺寸壁厚包', 'format': 'BOM ZIP', 'size': sz_tan_bom, 'url': dl_tan_bom, 'filename': '灶门炭治郎-V5-20盘换料清单与尺寸表.zip', 'desc': '含换料清单 PNG、A3 三视尺寸图 PNG、分色备料与零件壁厚 CSV'},
                {'title': '轻量化 3D 预览彩模（GLB）', 'format': 'GLB', 'size': tan_glb_sz, 'url': './models/tanjiro-v5.glb', 'filename': '灶门炭治郎-V5-3D彩模.glb', 'desc': '35 个独立分件彩模，兼容 Blender / Web / 手机端查看'},
                {'title': '高清设计三视图（V4 酒红全毛版 · 最新）', 'format': 'JPG', 'size': sz_tan_img, 'url': dl_tan_img, 'filename': '灶门炭治郎-V4酒红全毛版-设计三视图.jpg', 'desc': '全身酒红毛绒 + 银扣白腰带最新迭代原图'},
                {'title': '高清设计三视图（V3 米黄全毛版）', 'format': 'JPG', 'size': sz_tan_img_v3, 'url': dl_tan_img_v3, 'filename': '灶门炭治郎-V3米黄全毛版-设计三视图.jpg', 'desc': '全身米黄毛绒 + 银扣白腰带迭代原图'},
                {'title': '高清设计三视图（V2 毛绒胸黑裤版）', 'format': 'JPG', 'size': sz_tan_img_v2, 'url': dl_tan_img_v2, 'filename': '灶门炭治郎-V2毛绒胸黑裤版-设计三视图.jpg', 'desc': '米黄毛绒内胸 + 墨黑队服裤草履版原图'},
                {'title': '高清设计三视图（V1 队服金扣版）', 'format': 'JPG', 'size': sz_tan_img_v1, 'url': dl_tan_img_v1, 'filename': '灶门炭治郎-V1队服金扣版-设计三视图.jpg', 'desc': '初代墨黑队服金扣内衬三视图原稿'},
            ],
            'gallery': [
                {'id': 'turn-v4', 'title': '炭治郎 V4 · 酒红全毛版', 'src': img_tanjiro, 'kind': 'turnaround'},
                {'id': 'turn-v3', 'title': '炭治郎 V3 · 米黄全毛版', 'src': img_tanjiro_v3, 'kind': 'turnaround'},
                {'id': 'turn-v2', 'title': '炭治郎 V2 · 毛绒胸黑裤版', 'src': img_tanjiro_v2, 'kind': 'turnaround'},
                {'id': 'turn-v1', 'title': '炭治郎 V1 · 队服金扣版', 'src': img_tanjiro_v1, 'kind': 'turnaround'},
                {'id': 'hero',    'title': 'V5 彩色成品渲染正面', 'src': tan_prod_hero, 'kind': 'render'},
                {'id': '3view',   'title': '160mm A3 等比例三视尺寸图', 'src': tan_prod_3view, 'kind': 'blueprint'},
            ],
        },
        {
            'id': 'kokushibo',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'upper',
            'rankKanji': '壹',
            'rankLabel': '上弦之壹',
            'name': '黑死牟',
            'enName': 'KOKUSHIBO',
            'subtitle': '月之呼吸 · 绯尖高马尾六目 · 虚哭神去血目长刀',
            'tagline': '墨黑绯红挑染高马尾 · 六只红边金瞳与斑纹 · 血目日轮刀与黑刀鞘三视图',
            'has3D': False,
            'printReady': False,
            'accent': '#b5283a',
            'accent2': '#e2b23b',
            'sizeMm': [126.0, 160.0, 96.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 18 盘', 'colors': 9, 'weight': '预计 270 g', 'time': '工艺三视图已定稿'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '墨黑绯红挑染刺发与高马尾', 'detail': '双层尖刺发簇与脑后层次高马尾均带暗绯红发梢，配绯尖黑兔耳与杏粉耳衬。'},
                {'title': '六目红边金瞳与额颌斑纹', 'detail': '主眼刻「上弦」「壹」，上下辅眼对称排布并衔接额头与下颌绯红斑纹。'},
                {'title': '虚哭神去血目长刀 × 素白腰带剑道袴', 'detail': '右手持嵌满金瞳的暗红肉刃长刀，左手握黑刀鞘，配白结腰带与褶皱墨黑武士袴。'},
            ],
            'designSheet': {
                'src': img_kokushibo,
                'title': 'LABUBU × 上弦之壹 · 黑死牟 3D 建模三视图原稿',
                'spec': '正视图 / 侧视图 / 背面 · 绯尖高马尾 + 六目金瞳 + 虚哭神去血目长刀',
                'downloadUrl': dl_kok_img,
                'downloadSize': sz_kok_img,
                'palette': ['#1e1f24', '#9e2030', '#e5bc3a', '#f2efe9', '#e8c4a6'],
            },
            'finishedPhotos': [
                {'id': 'turn', 'title': '上弦之壹 · 黑死牟 设计原画三视图（3D 建模中）', 'edition': '月之呼吸标准配色', 'src': img_kokushibo, 'desc': '已完成高清三视图定稿，支持免费下载原图与结构参考检视。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图原稿', 'format': 'JPG', 'size': sz_kok_img, 'url': dl_kok_img, 'filename': '上弦之壹-黑死牟-高清建模设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率原始设计图，可直接用于参考建模'},
            ],
            'gallery': [
                {'id': 'turn', 'title': 'LABUBU × 黑死牟 3D 建模三视图', 'src': img_kokushibo, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'douma',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'upper',
            'rankKanji': '贰',
            'rankLabel': '上弦之贰',
            'name': '童磨',
            'enName': 'DOUMA',
            'subtitle': '血鬼术 · 莲叶冰 · 万世极乐教冠与双持金莲折扇',
            'tagline': '墨金教主冠与红泼墨浅金发 · 虹彩字瞳 · 绯红金边教袍与浮雕金莲双扇三视图',
            'has3D': False,
            'printReady': False,
            'accent': '#c89a34',
            'accent2': '#9c2834',
            'sizeMm': [144.0, 160.0, 84.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 17 盘', 'colors': 9, 'weight': '预计 255 g', 'time': '工艺三视图已定稿'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '墨黑镶金教主冠与泼红发顶', 'detail': '几何折面黑金冠帽与双垂系带独立分件，衔接浅金发顶绯红泼墨色块与脑后低马尾。'},
                {'title': '虹彩碧蓝字瞳与浅金毛绒内胸', 'detail': '双瞳刻「上弦」「贰」配清透青蓝渐变感，与浅米金毛绒胸口及经典九齿笑线呼应。'},
                {'title': '绯红金边教袍 × 双持莲花浮雕金折扇', 'detail': '酒红宽袍镶古金滚边与金穗腰带，双手对称持握立体莲花浮雕金色铁扇。'},
            ],
            'designSheet': {
                'src': img_douma,
                'title': 'LABUBU × 上弦之贰 · 童磨 3D 建模三视图（V4 毛绒腿红绳版）',
                'spec': '正视图 / 侧视图 / 背面 · 发顶红泼墨 + 红绳金穗腰带 + 全身毛绒光脚爪（最新迭代）',
                'downloadUrl': dl_dou_img,
                'downloadSize': sz_dou_img,
                'palette': ['#e5dcc2', '#9a2430', '#d2a238', '#222429', '#7ac4c8'],
            },
            'designVersions': [
                {
                    'id': 'v4-fur-rope',
                    'short': 'V4 毛绒·红绳',
                    'label': 'V4 · 全身毛绒腿 + 发顶红泼墨 + 红绳金穗（最新）',
                    'src': img_douma,
                    'title': 'LABUBU × 上弦之贰 · 童磨 三视图（V4 毛绒腿红绳版）',
                    'spec': '发顶绯红泼墨 + 绯红绳结金穗腰带 + 全身米白毛绒腿与怪兽脚爪（最新迭代）',
                    'downloadUrl': dl_dou_img,
                    'downloadSize': sz_dou_img,
                    'filename': '上弦之贰-童磨-V4毛绒腿红绳版-设计三视图.jpg',
                },
                {
                    'id': 'v3-fur-belt',
                    'short': 'V3 毛绒·金扣',
                    'label': 'V3 · 全身毛绒腿 + 领口红滴 + 金扣皮带版',
                    'src': img_douma_v3,
                    'title': 'LABUBU × 上弦之贰 · 童磨 三视图（V3 毛绒腿金扣版）',
                    'spec': '纯浅金发 + 领口血滴饰纹 + 复古金扣腰带 + 全身米白毛绒腿与怪兽脚爪',
                    'downloadUrl': dl_dou_img_v3,
                    'downloadSize': sz_dou_img_v3,
                    'filename': '上弦之贰-童磨-V3毛绒腿金扣版-设计三视图.jpg',
                },
                {
                    'id': 'v2-hakama-ref',
                    'short': 'V2 黑袴精修',
                    'label': 'V2 · 墨黑剑道袴 + 草履精修版',
                    'src': img_douma_v2,
                    'title': 'LABUBU × 上弦之贰 · 童磨 三视图（V2 黑袴精修版）',
                    'spec': '发顶红泼墨 + 绯红金边教袍 + 墨黑剑道袴 + 红绳金穗与日式草履（精修版）',
                    'downloadUrl': dl_dou_img_v2,
                    'downloadSize': sz_dou_img_v2,
                    'filename': '上弦之贰-童磨-V2黑袴精修版-设计三视图.jpg',
                },
                {
                    'id': 'v1-hakama',
                    'short': 'V1 黑袴初版',
                    'label': 'V1 · 墨黑剑道袴初版归档',
                    'src': img_douma_v1,
                    'title': 'LABUBU × 上弦之贰 · 童磨 三视图（V1 黑袴初版）',
                    'spec': '发顶红泼墨 + 绯红金边教袍 + 墨黑剑道袴 + 红绳金穗与日式草履（初版归档）',
                    'downloadUrl': dl_dou_img_v1,
                    'downloadSize': sz_dou_img_v1,
                    'filename': '上弦之贰-童磨-V1黑袴初版-设计三视图.jpg',
                },
            ],
            'finishedPhotos': [
                {'id': 'turn-v4', 'title': '童磨 V4 · 全身毛绒腿 + 红绳金穗版（最新）', 'edition': '万世极乐教标准配色', 'src': img_douma, 'desc': '保留发顶绯红泼墨与红绳金穗，融合 LABUBU 全身毛绒腿与光脚爪。'},
                {'id': 'turn-v3', 'title': '童磨 V3 · 全身毛绒腿 + 领口血滴金扣版', 'edition': '万世极乐教标准配色', 'src': img_douma_v3, 'desc': '纯浅金发配领口血滴纹与复古金扣腰带，纯正毛绒怪兽腿风格。'},
                {'id': 'turn-v2', 'title': '童磨 V2 · 墨黑剑道袴 + 草履精修版', 'edition': '万世极乐教标准配色', 'src': img_douma_v2, 'desc': '经典黑袴红绳与日式草履装扮精修版，细节完整保留。'},
                {'id': 'turn-v1', 'title': '童磨 V1 · 墨黑剑道袴初版归档', 'edition': '万世极乐教标准配色', 'src': img_douma_v1, 'desc': '初代墨黑剑道袴原稿留存，方便全程对比四版迭代演进。'},
            ],
            'downloads': [
                {'title': '高清设计三视图（V4 毛绒腿红绳版 · 最新）', 'format': 'JPG', 'size': sz_dou_img, 'url': dl_dou_img, 'filename': '上弦之贰-童磨-V4毛绒腿红绳版-设计三视图.jpg', 'desc': '发顶红泼墨 + 红绳金穗 + 全身毛绒腿最新迭代原图'},
                {'title': '高清设计三视图（V3 毛绒腿金扣版）', 'format': 'JPG', 'size': sz_dou_img_v3, 'url': dl_dou_img_v3, 'filename': '上弦之贰-童磨-V3毛绒腿金扣版-设计三视图.jpg', 'desc': '领口红滴 + 金扣皮带 + 全身毛绒腿迭代原图'},
                {'title': '高清设计三视图（V2 黑袴精修版）', 'format': 'JPG', 'size': sz_dou_img_v2, 'url': dl_dou_img_v2, 'filename': '上弦之贰-童磨-V2黑袴精修版-设计三视图.jpg', 'desc': '墨黑剑道袴 + 红绳草履精修版原图'},
                {'title': '高清设计三视图（V1 黑袴初版归档）', 'format': 'JPG', 'size': sz_dou_img_v1, 'url': dl_dou_img_v1, 'filename': '上弦之贰-童磨-V1黑袴初版-设计三视图.jpg', 'desc': '初代墨黑剑道袴原稿留存'},
            ],
            'gallery': [
                {'id': 'turn-v4', 'title': '童磨 V4 · 毛绒腿红绳版', 'src': img_douma, 'kind': 'turnaround'},
                {'id': 'turn-v3', 'title': '童磨 V3 · 毛绒腿金扣版', 'src': img_douma_v3, 'kind': 'turnaround'},
                {'id': 'turn-v2', 'title': '童磨 V2 · 黑袴精修版', 'src': img_douma_v2, 'kind': 'turnaround'},
                {'id': 'turn-v1', 'title': '童磨 V1 · 黑袴初版', 'src': img_douma_v1, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'akaza',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'upper',
            'rankKanji': '叁',
            'rankLabel': '上弦之叁',
            'name': '猗窝座',
            'enName': 'AKAZA',
            'subtitle': '破坏杀 · 玫粉短刺发 · 金边紫马甲三视图',
            'tagline': '玫红短刺发壳 · 藏蓝武纹字瞳 · 暗紫金边短袍与红珠腕踝饰',
            'has3D': False,
            'printReady': False,
            'accent': '#eb5879',
            'accent2': '#38a89d',
            'sizeMm': [112.0, 160.0, 78.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 15 盘', 'colors': 9, 'weight': '预计 230 g', 'time': '可预约加急建模'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '玫红短刺发壳与粉耳衬', 'detail': '饱满层次感刺毛发雕配高对比浅粉内耳，适配双喷头分区打印。'},
                {'title': '破坏杀藏蓝面纹与金黄字瞳', 'detail': '额头与面颊对称藏蓝刺青，左右字瞳刻「上弦」「叁」，保留九齿笑线。'},
                {'title': '暗紫金边马甲 × 青翠腰绳 × 念珠腕踝', 'detail': '暗紫无袖背心镶古金滚边、翡翠青编织腰绳配白色武道宽裤与绯红念珠。'},
            ],
            'designSheet': {
                'src': img_akaza,
                'title': 'LABUBU × 上弦之叁 · 猗窝座 3D 建模三视图原稿',
                'spec': '正视图 / 侧视图 / 背面 · 玫红刺发 + 藏蓝刺青 + 暗紫金边马甲',
                'downloadUrl': dl_aka_img,
                'downloadSize': sz_aka_img,
                'palette': ['#e24d6e', '#253752', '#562b7c', '#2a9d8f', '#f2cb38'],
            },
            'finishedPhotos': [
                {'id': 'turn', 'title': '上弦之叁 · 猗窝座 设计原画三视图（3D 建模中）', 'edition': '标准破坏杀配色', 'src': img_akaza, 'desc': '已完成高清三视图定稿，支持免费下载原图与预约 3D 分件加急建模/首发成品。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图原稿', 'format': 'JPG', 'size': sz_aka_img, 'url': dl_aka_img, 'filename': '上弦之叁-猗窝座-高清建模设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率原始设计图，可直接用于参考建模'},
            ],
            'gallery': [
                {'id': 'turn', 'title': 'LABUBU × 猗窝座 3D 建模三视图', 'src': img_akaza, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'zohakuten',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'upper',
            'rankKanji': '肆',
            'rankLabel': '上弦之肆',
            'name': '憎珀天',
            'enName': 'ZOHAKUTEN',
            'subtitle': '血鬼术 · 五面憎字雷鼓环 · 古金领饰与双刃鼓槌',
            'tagline': '墨黑刺发双褐角 · 正序「上弦」「肆」金瞳 · 背负五面「憎」字雷鼓环三视图',
            'has3D': False,
            'printReady': False,
            'accent': '#b8832c',
            'accent2': '#5f402e',
            'sizeMm': [148.0, 160.0, 88.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 18 盘', 'colors': 9, 'weight': '预计 275 g', 'time': '工艺三视图已定稿'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '墨黑双角刺发 × 正序「上弦」「肆」金瞳', 'detail': '双侧褐角独立插接于黑发壳，额心深褐菱形印记与左「上弦」右「肆」鎏金字瞳清晰锐利。'},
                {'title': '背部五面「憎」字铆钉木纹雷鼓环', 'detail': '青铜木环串联五面带黑色铆钉与立体「憎」字鼓面的雷神太鼓，背部插销支撑稳固。'},
                {'title': '古金折扇领 × 深棕毛绒身 × 金柄骨刃鼓槌', 'detail': '鎏金褶领配素白绳结腰带与深褐毛绒全身，左右手对称握持金柄象牙白双头鼓槌。'},
            ],
            'designSheet': {
                'src': img_zohakuten,
                'title': 'LABUBU × 上弦之肆 · 憎珀天 3D 建模三视图原稿',
                'spec': '正视图 / 侧视图 / 背面 · 双褐角黑发 + 五面憎字雷鼓环 + 古金领与金柄骨刃鼓槌',
                'downloadUrl': dl_zoh_img,
                'downloadSize': sz_zoh_img,
                'palette': ['#232328', '#5b4030', '#caa044', '#ece0c6', '#f2f0ea'],
            },
            'finishedPhotos': [
                {'id': 'turn', 'title': '上弦之肆 · 憎珀天 设计原画三视图（3D 建模中）', 'edition': '五雷鼓古金标准配色', 'src': img_zohakuten, 'desc': '已完成高清三视图定稿，补齐上弦壹至陆全员三视图档案。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图原稿', 'format': 'JPG', 'size': sz_zoh_img, 'url': dl_zoh_img, 'filename': '上弦之肆-憎珀天-高清建模设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率原始设计图，可直接用于参考建模'},
            ],
            'gallery': [
                {'id': 'turn', 'title': 'LABUBU × 憎珀天 3D 建模三视图', 'src': img_zohakuten, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'gyokko',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'upper',
            'rankKanji': '伍',
            'rankLabel': '上弦之伍',
            'name': '玉壶',
            'enName': 'GYOKKO',
            'subtitle': '血鬼术 · 水狱钵 · 青绿鱼鳍与青花瓷玉壶三视图',
            'tagline': '蔚蓝碧青尖刺发壳与侧鱼鳍 · 鎏金字瞳 · 紫纹腰裙与青花瓷壶水球三视图',
            'has3D': False,
            'printReady': False,
            'accent': '#2689c8',
            'accent2': '#42b8a8',
            'sizeMm': [136.0, 160.0, 82.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 17 盘', 'colors': 9, 'weight': '预计 250 g', 'time': '工艺三视图已定稿'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '海蓝碧青挑染发壳 × 两侧透明感鱼鳍', 'detail': '波浪卷毛发壳带碧青尖刺与耳尖渐变，两侧向外舒展薄翼鱼鳍，独立插槽装配。'},
                {'title': '上弦伍金瞳 × 紫波浪云领与褶裙', 'detail': '双瞳刻「上弦」「伍」配眉间紫点，肩部深蓝金边海浪披领衔接紫裙与金结腰带。'},
                {'title': '右托蓝水球 × 左抱青花瓷波纹玉壶', 'detail': '白爪右手稳托珠光水球，左手怀抱白底青花海浪纹圆腹瓷壶，配件可拆卸展示。'},
            ],
            'designSheet': {
                'src': img_gyokko,
                'title': 'LABUBU × 上弦之伍 · 玉壶 3D 建模三视图原稿',
                'spec': '正视图 / 侧视图 / 背面 · 海蓝碧青发壳鱼鳍 + 紫纹腰裙 + 青花瓷玉壶与水球',
                'downloadUrl': dl_gyo_img,
                'downloadSize': sz_gyo_img,
                'palette': ['#2c7ec4', '#55c4b0', '#583482', '#d7a846', '#eef2f5'],
            },
            'finishedPhotos': [
                {'id': 'turn', 'title': '上弦之伍 · 玉壶 设计原画三视图（3D 建模中）', 'edition': '水狱钵青花瓷标准配色', 'src': img_gyokko, 'desc': '已完成高清三视图定稿，支持免费下载原图与结构参考检视。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图原稿', 'format': 'JPG', 'size': sz_gyo_img, 'url': dl_gyo_img, 'filename': '上弦之伍-玉壶-高清建模设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率原始设计图，可直接用于参考建模'},
            ],
            'gallery': [
                {'id': 'turn', 'title': 'LABUBU × 玉壶 3D 建模三视图', 'src': img_gyokko, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'nezuko',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'slayer',
            'rankKanji': '祢',
            'rankLabel': '鬼杀队',
            'name': '灶门祢豆子',
            'enName': 'NEZUKO KAMADO',
            'subtitle': '血鬼术 · 爆血 · 竹筒麻叶纹和服三视图',
            'tagline': '墨黑炽橙波浪长发 · 翡翠竹筒与樱粉麻叶纹和服 · 3D 分件排期中',
            'has3D': False,
            'printReady': False,
            'accent': '#f28ab2',
            'accent2': '#63b468',
            'sizeMm': [102.0, 160.0, 76.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 16 盘', 'colors': 9, 'weight': '预计 210 g', 'time': '可预约加急建模'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '墨黑波浪长发 × 炽橙发梢', 'detail': '波浪发梢分色接缝沿卷度自然过渡，附左耳樱粉蝴蝶结独立小件。'},
                {'title': '翡翠竹筒与绯红系带', 'detail': '竹节凸环独立插接，卡位贴合面部腮弧，避免遮挡樱粉圆瞳。'},
                {'title': '麻叶纹粉和服 × 红白市松腰带', 'detail': '黑色羽织外罩 + 浮雕麻叶纹粉色和服 + 红白格腰封，层次分明。'},
            ],
            'designSheet': {
                'src': img_nezuko,
                'title': 'LABUBU × 灶门祢豆子 3D 建模三视图原稿',
                'spec': '正视图 / 侧面 / 背面 · 麻叶纹和服 + 翡翠竹筒设定',
                'downloadUrl': dl_nez_img,
                'downloadSize': sz_nez_img,
                'palette': ['#1e1e24', '#ff7a1f', '#f28ab2', '#63b468', '#d9363e'],
            },
            'finishedPhotos': [
                {'id': 'turn', 'title': '设计原画三视图（3D 建模中）', 'edition': '标准麻叶纹配色', 'src': img_nezuko, 'desc': '已完成高清三视图定稿，支持预约 3D 分件加急建模与首发成品打印。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图原稿', 'format': 'JPG', 'size': sz_nez_img, 'url': dl_nez_img, 'filename': '灶门祢豆子-高清建模设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率原始设计图，可直接用于参考建模'},
            ],
            'gallery': [
                {'id': 'turn', 'title': 'LABUBU × 祢豆子 3D 建模三视图', 'src': img_nezuko, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'zenitsu',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'slayer',
            'rankKanji': '善',
            'rankLabel': '鬼杀队',
            'name': '我妻善逸',
            'enName': 'ZENITSU AGATSUMA',
            'subtitle': '雷之呼吸 · 霹雳一闪 · 鳞纹羽织与雷纹日轮刀',
            'tagline': '明黄炽橙方尾短发 · 三角鳞纹羽织 · 黑身金雷纹日轮刀三视图',
            'has3D': False,
            'printReady': False,
            'accent': '#f5c238',
            'accent2': '#ef7d22',
            'sizeMm': [114.0, 160.0, 76.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 16 盘', 'colors': 8, 'weight': '预计 225 g', 'time': '可预约加急建模'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '明黄渐变炽橙方尾发壳', 'detail': '双层块状发梢天然适配双色分区，搭配橙尖明黄兔耳与樱粉耳衬。'},
                {'title': '白三角鳞纹黄橙羽织', 'detail': '羽织表面浮雕白色等边三角鳞纹，与米金毛绒内身独立分件插接。'},
                {'title': '雷之呼吸 · 金雷纹日轮刀', 'detail': '墨黑刀身镶嵌贯穿金雷纹，配四瓣白底金边刀镡与白绫缠柄。'},
            ],
            'designSheet': {
                'src': img_zenitsu,
                'title': 'LABUBU × 鬼杀队 · 我妻善逸 3D 建模三视图（V3 队服金扣版）',
                'spec': '正视图 / 侧视图 / 背面 · 墨黑鬼杀队立领金扣制服 + 白腰带草履 + 金雷纹日轮刀',
                'downloadUrl': dl_zen_img,
                'downloadSize': sz_zen_img,
                'palette': ['#f5cc38', '#ef7d22', '#1d2024', '#ffffff', '#c7ab88'],
            },
            'designVersions': [
                {
                    'id': 'v3-uniform',
                    'short': 'V3 队服金扣',
                    'label': 'V3 · 鬼杀队立领金扣制服 + 白绑腿草履（最新）',
                    'src': img_zenitsu,
                    'title': 'LABUBU × 鬼杀队 · 我妻善逸 三视图（V3 队服金扣版）',
                    'spec': '墨黑鬼杀队立领金扣制服 + 银扣白腰带 + 白绑腿黄系绳与日式草履（最新迭代）',
                    'downloadUrl': dl_zen_img,
                    'downloadSize': sz_zen_img,
                    'filename': '鬼杀队-我妻善逸-V3队服金扣版-设计三视图.jpg',
                },
                {
                    'id': 'v2-gold-belt',
                    'short': 'V2 金毛·白腰带',
                    'label': 'V2 · 亮金橙毛绒身 + 鬼杀队银扣白腰带',
                    'src': img_zenitsu_v2,
                    'title': 'LABUBU × 鬼杀队 · 我妻善逸 三视图（V2 金毛白腰带版）',
                    'spec': '亮金橙渐变毛绒内身 + 鬼杀队银扣白腰带 + 黑色指尖与金雷纹日轮刀',
                    'downloadUrl': dl_zen_img_v2,
                    'downloadSize': sz_zen_img_v2,
                    'filename': '鬼杀队-我妻善逸-V2金毛白腰带版-设计三视图.jpg',
                },
                {
                    'id': 'v1-beige-fur',
                    'short': 'V1 浅米毛绒',
                    'label': 'V1 · 浅米金毛绒无腰带初版',
                    'src': img_zenitsu_v1,
                    'title': 'LABUBU × 鬼杀队 · 我妻善逸 三视图（V1 浅米毛绒版）',
                    'spec': '明黄炽橙方尾短发 + 三角鳞纹羽织 + 浅米金毛绒内身初版归档',
                    'downloadUrl': dl_zen_img_v1,
                    'downloadSize': sz_zen_img_v1,
                    'filename': '鬼杀队-我妻善逸-V1浅米毛绒版-设计三视图.jpg',
                },
            ],
            'finishedPhotos': [
                {'id': 'turn-v3', 'title': '我妻善逸 V3 · 鬼杀队立领金扣制服版（最新）', 'edition': '雷之呼吸标准配色', 'src': img_zenitsu, 'desc': '墨黑鬼杀队金扣队服 + 银扣白腰带 + 白色绑腿与日式草履，还原动画正装造型。'},
                {'id': 'turn-v2', 'title': '我妻善逸 V2 · 亮金毛绒 + 鬼杀队白腰带版', 'edition': '雷之呼吸标准配色', 'src': img_zenitsu_v2, 'desc': '亮金橙渐变毛绒身体配银扣白腰带与怪兽脚爪版本留存。'},
                {'id': 'turn-v1', 'title': '我妻善逸 V1 · 浅米毛绒初版归档', 'edition': '雷之呼吸标准配色', 'src': img_zenitsu_v1, 'desc': '初版浅米金毛绒无腰带设计原稿完整留存，便于三版细节对比。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图（V3 队服金扣版 · 最新）', 'format': 'JPG', 'size': sz_zen_img, 'url': dl_zen_img, 'filename': '鬼杀队-我妻善逸-V3队服金扣版-设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率 V3 鬼杀队立领金扣制服原图'},
                {'title': '高清建模设计三视图（V2 金毛白腰带版）', 'format': 'JPG', 'size': sz_zen_img_v2, 'url': dl_zen_img_v2, 'filename': '鬼杀队-我妻善逸-V2金毛白腰带版-设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率 V2 亮金毛绒 + 银扣白腰带原图'},
                {'title': '高清建模设计三视图（V1 浅米毛绒初版）', 'format': 'JPG', 'size': sz_zen_img_v1, 'url': dl_zen_img_v1, 'filename': '鬼杀队-我妻善逸-V1浅米毛绒版-设计三视图.jpg', 'desc': '正/侧/背三视角浅米毛绒初版原稿留存'},
            ],
            'gallery': [
                {'id': 'turn-v3', 'title': '我妻善逸 V3 · 队服金扣版', 'src': img_zenitsu, 'kind': 'turnaround'},
                {'id': 'turn-v2', 'title': '我妻善逸 V2 · 金毛白腰带版', 'src': img_zenitsu_v2, 'kind': 'turnaround'},
                {'id': 'turn-v1', 'title': '我妻善逸 V1 · 浅米毛绒版', 'src': img_zenitsu_v1, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'inosuke',
            'series': 'demon-labubu',
            'categoryTag': '160mm 分色手办',
            'faction': 'slayer',
            'rankKanji': '猪',
            'rankLabel': '鬼杀队',
            'name': '嘴平伊之助',
            'enName': 'INOSUKE HASHIBIRA',
            'subtitle': '兽之呼吸 · 猪突猛进 · 山猪头套与锯齿双日轮刀',
            'tagline': '灰毛山猪獠牙头套 · 碧绿双瞳 · 棕毛腰裙与锯齿双日轮刀三视图',
            'has3D': False,
            'printReady': False,
            'accent': '#4da6e8',
            'accent2': '#1fb57a',
            'sizeMm': [132.0, 160.0, 78.0],
            'nominalHeightMm': 160.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 16 盘', 'colors': 8, 'weight': '预计 240 g', 'time': '可预约加急建模'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '灰毛山猪獠牙头套与兔耳', 'detail': '立体粉鼻头、象牙白上翘獠牙与蓝瞳猪眼可独立分件插接，配灰耳樱粉内衬。'},
                {'title': '兽毛鹿皮腰裙与蓝带束腰', 'detail': '灰毛上身衔接天蓝腰带、层叠棕毛鹿皮裙、深藏蓝灯笼裤与毛边绑腿。'},
                {'title': '锯齿刃蓝灰双持日轮刀', 'detail': '左右双手对称持握锯齿崩口蓝灰刀刃与白布缠柄，自带可拆卸刀身卡槽。'},
            ],
            'designSheet': {
                'src': img_inosuke,
                'title': 'LABUBU × 鬼杀队 · 嘴平伊之助 3D 建模三视图原稿',
                'spec': '正视图 / 侧视图 / 背面 · 山猪獠牙头套 + 棕毛腰裙 + 锯齿双日轮刀',
                'downloadUrl': dl_ino_img,
                'downloadSize': sz_ino_img,
                'palette': ['#858f98', '#ee9fad', '#2898dc', '#8f5a38', '#486a87'],
            },
            'finishedPhotos': [
                {'id': 'turn', 'title': '鬼杀队 · 嘴平伊之助 设计原画三视图（3D 建模中）', 'edition': '兽之呼吸标准配色', 'src': img_inosuke, 'desc': '已完成高清三视图定稿，支持免费下载原图与预约 3D 分件加急建模/首发成品。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图原稿', 'format': 'JPG', 'size': sz_ino_img, 'url': dl_ino_img, 'filename': '鬼杀队-嘴平伊之助-高清建模设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率原始设计图，可直接用于参考建模'},
            ],
            'gallery': [
                {'id': 'turn', 'title': 'LABUBU × 嘴平伊之助 3D 建模三视图', 'src': img_inosuke, 'kind': 'turnaround'},
            ],
        },
        {
            'id': 'squirtle',
            'series': 'pokemon-life',
            'categoryTag': '实用生活 · 存钱罐',
            'faction': 'pokemon',
            'rankKanji': '龟',
            'rankLabel': '宝可梦',
            'name': '杰尼龟存钱罐',
            'enName': 'SQUIRTLE PIGGY BANK',
            'subtitle': '水系经典 · 坐姿 Q 版 · 背壳投币口实用潮玩',
            'tagline': '晴空蓝坐姿圆润本体 · 奶黄六边形腹甲 · 褐白双色龟壳投币存钱罐三视图',
            'has3D': False,
            'printReady': False,
            'accent': '#55b4e8',
            'accent2': '#b56c43',
            'sizeMm': [118.0, 150.0, 136.0],
            'nominalHeightMm': 150.0,
            'stats': {'parts': '建模排期中', 'plates': '规划 8 盘', 'colors': 6, 'weight': '预计 280 g', 'time': '可预约加急建模'},
            'versions': [{'id': 'design-v1', 'label': '设计三视图 V1', 'short': '2D', 'model': None, 'note': '高清正/侧/背三视图，拖入 .glb 即刻升级 3D 拆解'}],
            'defaultVersion': 'design-v1',
            'designNotes': [
                {'title': '坐姿晴空蓝本体与卷浪尾', 'detail': '圆润一体坐姿外壳配立体卷曲螺旋尾，无需复杂支架即可稳定放置桌面。'},
                {'title': '奶黄六边形腹甲与大眼分件', 'detail': '独立奶黄腹甲板块与红褐高光双瞳插槽，零手涂即可呈现细腻立体分层。'},
                {'title': '褐白双色龟壳隐藏投币口', 'detail': '背部红褐龟壳配奶白包边，顶部内置横向硬币投币槽，兼顾摆件颜值与存钱功能。'},
            ],
            'designSheet': {
                'src': img_squirtle,
                'title': '宝可梦 · 坐姿杰尼龟存钱罐 3D 建模三视图原稿',
                'spec': '正视图 / 侧视图 / 背面 · 晴空蓝坐姿本体 + 奶黄腹甲 + 背部龟壳投币口',
                'downloadUrl': dl_squ_img,
                'downloadSize': sz_squ_img,
                'palette': ['#5ab2df', '#efe39d', '#a25c39', '#f4f4f2', '#7a2c26'],
            },
            'finishedPhotos': [
                {'id': 'turn', 'title': '宝可梦 · 杰尼龟存钱罐 设计原画三视图（3D 建模中）', 'edition': '经典水蓝标准配色', 'src': img_squirtle, 'desc': '已完成高清三视图定稿，含背部硬币投币口设计，支持免费下载原图与预约 3D 建模/首发成品。'},
            ],
            'downloads': [
                {'title': '高清建模设计三视图原稿', 'format': 'JPG', 'size': sz_squ_img, 'url': dl_squ_img, 'filename': '宝可梦-杰尼龟存钱罐-高清建模设计三视图.jpg', 'desc': '正/侧/背三视角高分辨率原始设计图，可直接用于参考建模'},
            ],
            'gallery': [
                {'id': 'turn', 'title': '宝可梦 · 杰尼龟存钱罐 3D 建模三视图', 'src': img_squirtle, 'kind': 'turnaround'},
            ],
        },
    ],
}

(DATA_DIR / 'catalog.json').write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding='utf-8')
print('Wrote full portal catalog.json successfully!')
for c in catalog['characters']:
    print(f"  {c['rankLabel']} {c['name']}: 3D={c['has3D']}, photos={len(c['finishedPhotos'])}, downloads={len(c['downloads'])}, parts={len(c.get('parts', []))}")
