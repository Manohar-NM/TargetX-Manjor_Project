import pypdf

def audit_pdf_geometry(pdf_path):
    reader = pypdf.PdfReader(pdf_path)
    page = reader.pages[0]
    
    # Page size: 595.28 x 841.89 points (A4 portrait: 210mm x 297mm)
    page_width_pt = float(page.mediabox.width)
    page_height_pt = float(page.mediabox.height)
    pt_to_mm = 25.4 / 72.0
    
    print(f"Page Dimensions: {page_width_pt:.2f} x {page_height_pt:.2f} pt ({page_width_pt * pt_to_mm:.2f} x {page_height_pt * pt_to_mm:.2f} mm)")
    
    left_margin_limit_mm = 13.5
    right_margin_limit_mm = 196.5
    bottom_margin_limit_mm = 12.0
    
    elements = []
    
    def visitor(text, cm, tm, font_dict, font_size):
        if text.strip():
            # In PDF coordinates, origin (0, 0) is bottom-left
            # X is tm[4], Y is tm[5] (from bottom)
            x_pt = tm[4]
            y_from_bottom_pt = tm[5]
            y_from_top_mm = (page_height_pt - y_from_bottom_pt) * pt_to_mm
            x_mm = x_pt * pt_to_mm
            
            # Approximate width of text based on font size and character count
            # Average char width ~ 0.55 * font_size
            char_w_pt = (font_size or 8.0) * 0.55
            width_mm = len(text) * char_w_pt * pt_to_mm
            x_end_mm = x_mm + width_mm
            
            elements.append({
                "text": text.strip(),
                "x_mm": x_mm,
                "x_end_mm": x_end_mm,
                "y_from_top_mm": y_from_top_mm,
                "font_size": font_size
            })
            
    page.extract_text(visitor_text=visitor)
    
    print(f"\nExtracted {len(elements)} positioned text fragments.")
    
    clipped_right = []
    clipped_left = []
    clipped_bottom = []
    
    for el in elements:
        if el["x_end_mm"] > right_margin_limit_mm and "Page" not in el["text"]:
            clipped_right.append(el)
        if el["x_mm"] < left_margin_limit_mm:
            clipped_left.append(el)
        if el["y_from_top_mm"] > (297.0 - bottom_margin_limit_mm):
            clipped_bottom.append(el)
            
    print("\n--- BOUNDARY CHECK RESULTS ---")
    print(f"Right margin overflow (> 196.5 mm): {len(clipped_right)}")
    for c in clipped_right:
        print(f"  OVERFLOW RIGHT: '{c['text'][:30]}' (X_start: {c['x_mm']:.1f}mm, X_end: {c['x_end_mm']:.1f}mm)")
        
    print(f"Left margin underflow (< 13.5 mm): {len(clipped_left)}")
    for c in clipped_left:
        print(f"  UNDERFLOW LEFT: '{c['text'][:30]}' (X_start: {c['x_mm']:.1f}mm)")
        
    print(f"Bottom margin overflow (> 285 mm): {len(clipped_bottom)}")
    for c in clipped_bottom:
        print(f"  OVERFLOW BOTTOM: '{c['text'][:30]}' (Y: {c['y_from_top_mm']:.1f}mm)")
        
    # Inspect specific sections
    print("\n--- CRITICAL SECTIONS POSITION CHECK ---")
    for el in elements:
        t = el["text"]
        if "EFFICIENCY (ML)" in t:
            print(f"Heading 'EFFICIENCY (ML)': X={el['x_mm']:.2f}mm, X_end={el['x_end_mm']:.2f}mm, Y={el['y_from_top_mm']:.2f}mm")
        elif "Unseen-Gene Generalization" in t:
            print(f"Validation Section Start: Y={el['y_from_top_mm']:.2f}mm")
        elif "TargetX CRISPR Computational Platform" in t:
            print(f"Footer Line: Y={el['y_from_top_mm']:.2f}mm")
        elif "#10" in t and "gRNA_10" in t:
            print(f"Candidate #10 row: Y={el['y_from_top_mm']:.2f}mm")

audit_pdf_geometry("TX-REP-264407_polished.pdf")
